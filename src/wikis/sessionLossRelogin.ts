import type { Mwn } from 'mwn';
import { logger } from '../runtime/logger.ts';

/**
 * A bot-password session that expires on its own is harmless: mwn sees
 * `assertuserfailed`, calls `login()` and retries the request. A RE-login that
 * races with the requests which triggered it is not.
 *
 * mwn shares one cookie jar across concurrent requests, so when the session has
 * expired EVERY request in flight comes back `assertuserfailed` and each
 * response carries a fresh session cookie. Those responses overwrite the jar
 * between the login-token GET and the login POST of the single shared re-login
 * (mwn dedupes concurrent `login()` calls through `loginInProgress`). The login
 * POST then lands in a session that never saw the token, MediaWiki answers
 * `authpage-cannot-login-continue` (`ApiLogin.php`, the token `wasNew()`), and
 * mwn rejects the original request with that failure — surfaced to the tool as
 * "Unable to continue login. Your session most likely timed out."
 *
 * By the time the login POST has failed the conflicting responses have landed
 * and the jar is consistent again, so ONE retry of the same login succeeds.
 * Concurrent callers still share a single attempt: mwn's `loginInProgress`
 * dedupe sits inside the wrapped `login` and sees every retry.
 *
 * Not covered: OAuth requests never call `login()`, so the wrapper is inert on
 * an OAuth wiki.
 */

/**
 * MediaWiki declares the lost-session failure in `ApiLogin` as
 * `authpage-cannot-login-continue`, but the API response carries only the
 * localized message text under `login.reason` (no machine-readable code), and
 * mwn copies it into the error as `info` prefixed by the result
 * ("Failed: …"). The message text is therefore the only identifier available;
 * the wiki's content language governs the wording, and the English wording is
 * what this deployment's wikis use.
 */
const SESSION_LOST_REASON = /Unable to continue login/i;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/**
 * True for the `mwn_failedlogin` rejection mwn raises when the wiki reports a
 * session-lost login failure (as opposed to a rejected credential).
 */
export function isSessionLostLoginError(err: unknown): boolean {
	if (!(err instanceof Error) || !('code' in err) || err.code !== 'mwn_failedlogin') {
		return false;
	}
	const response = 'response' in err ? err.response : undefined;
	const login = isRecord(response) && isRecord(response.login) ? response.login : undefined;
	return (
		login?.result === 'Failed' &&
		typeof login.reason === 'string' &&
		SESSION_LOST_REASON.test(login.reason)
	);
}

/**
 * Wraps `bot.login` so a session-lost login failure is retried once. The
 * receiver is preserved for the same reason as in `mwnErrorSanitizer`: mwn
 * reaches its own methods through `this`, so rebinding would cut out every
 * proxy layered outside this one (the per-request call bounds, in particular).
 */
export function withSessionLossRelogin(bot: Mwn, wikiKey?: string): Mwn {
	return new Proxy(bot, {
		get(target, prop, receiver): unknown {
			if (prop !== 'login') {
				return Reflect.get(target, prop, receiver);
			}
			return async (...args: Parameters<Mwn['login']>): Promise<unknown> => {
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Reflect.get returns the login method of the wrapped instance
				const login = Reflect.get(target, 'login', receiver) as (
					...a: Parameters<Mwn['login']>
				) => Promise<unknown>;
				try {
					return await login.apply(receiver, args);
				} catch (err: unknown) {
					if (!isSessionLostLoginError(err)) {
						throw err;
					}
					logger.warning('Retrying sign-in after session loss during a concurrent relogin', {
						wikiKey,
					});
					return login.apply(receiver, args);
				}
			};
		},
	});
}
