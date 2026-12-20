import { describe, expect, it, vi } from 'vitest';
import { Mwn } from 'mwn';
import {
	isSessionLostLoginError,
	withSessionLossRelogin,
} from '../../src/wikis/sessionLossRelogin.ts';

// A request as mwn hands it to its HTTP layer: a query as a GET, anything else as a POST.
interface RawRequest {
	params?: Record<string, string>;
	data?: string;
}

function paramsOf(request: RawRequest): URLSearchParams {
	return new URLSearchParams(request.data ?? request.params);
}

// What MediaWiki's ApiLogin answers when the login POST arrives in a session
// that never fetched the login token (the `wasNew()` branch, code `sessionlost`).
const SESSION_LOST = {
	login: {
		result: 'Failed',
		reason: 'Unable to continue login. Your session most likely timed out.',
	},
};

const WRONG_PASSWORD = {
	login: { result: 'Failed', reason: 'Incorrect username or password entered.' },
};

// Every part of a successful sign-in in one body, so it answers each request
// an anonymous, token or bot-password sign-in makes: mwn reads only the part it
// asked for.
const SIGNED_IN = {
	login: { result: 'Success', lgusername: 'Bot' },
	query: {
		tokens: { logintoken: 'login-token', csrftoken: 'csrf-token' },
		general: { legaltitlechars: ' A-Za-z0-9' },
		namespaces: { '0': { id: 0, name: '', canonical: '' } },
		namespacealiases: [],
		userinfo: { rights: [] },
	},
};

interface Harness {
	bot: Mwn;
	/** How many `action=login` POSTs the wiki received. */
	loginPosts: () => number;
}

// A real Mwn with only its HTTP layer stubbed, so mwn's own login logic runs.
// The n-th `action=login` POST is answered with the n-th entry of `loginAnswers`
// (the last repeating); the login-token query and everything else is answered
// as a successful sign-in.
function wrappedBot(...loginAnswers: object[]): Harness {
	let loginPosts = 0;
	const bot = new Mwn({
		apiUrl: 'https://wiki.example.com/w/api.php',
		username: 'Bot@MCP',
		password: 'secret',
	});
	vi.spyOn(bot, 'rawRequest').mockImplementation((async (request: RawRequest) => {
		const params = paramsOf(request);
		if (params.get('action') === 'login') {
			const answer = loginAnswers[Math.min(loginPosts, loginAnswers.length - 1)] ?? SIGNED_IN;
			loginPosts += 1;
			return { data: answer };
		}
		return { data: SIGNED_IN };
	}) as never);
	return { bot: withSessionLossRelogin(bot, 'wiki'), loginPosts: () => loginPosts };
}

describe('isSessionLostLoginError', () => {
	it('recognises mwn’s session-lost login failure', async () => {
		const { bot } = wrappedBot(SESSION_LOST);

		const rejected = await bot.login().then(
			() => undefined,
			(err: unknown) => err,
		);

		expect(isSessionLostLoginError(rejected)).toBe(true);
	});

	it('does not treat a refused credential as a session loss', async () => {
		const { bot } = wrappedBot(WRONG_PASSWORD);

		const rejected = await bot.login().then(
			() => undefined,
			(err: unknown) => err,
		);

		expect(isSessionLostLoginError(rejected)).toBe(false);
	});

	it('ignores errors that are not login failures', () => {
		expect(isSessionLostLoginError(new Error('Unable to continue login'))).toBe(false);
		expect(isSessionLostLoginError({ code: 'mwn_failedlogin' })).toBe(false);
		expect(isSessionLostLoginError(null)).toBe(false);
	});
});

describe('withSessionLossRelogin', () => {
	it('retries the sign-in once when it fails with the lost-session message', async () => {
		const { bot, loginPosts } = wrappedBot(SESSION_LOST, SIGNED_IN);

		await expect(bot.login()).resolves.toMatchObject({ result: 'Success' });

		expect(loginPosts()).toBe(2);
	});

	it('does not retry a refused credential', async () => {
		const { bot, loginPosts } = wrappedBot(WRONG_PASSWORD);

		await expect(bot.login()).rejects.toMatchObject({ code: 'mwn_failedlogin' });

		expect(loginPosts()).toBe(1);
	});

	it('gives up after the one retry', async () => {
		const { bot, loginPosts } = wrappedBot(SESSION_LOST);

		await expect(bot.login()).rejects.toMatchObject({ code: 'mwn_failedlogin' });

		expect(loginPosts()).toBe(2);
	});

	it('lets concurrent sign-ins share the one retry', async () => {
		const { bot, loginPosts } = wrappedBot(SESSION_LOST, SIGNED_IN);

		const outcomes = await Promise.allSettled([bot.login(), bot.login()]);

		expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
		// One failed attempt plus one shared retry, not one retry per caller.
		expect(loginPosts()).toBe(2);
	});

	it('passes every other method through unchanged', async () => {
		const { bot } = wrappedBot();

		await expect(bot.request({ action: 'query', meta: 'siteinfo' })).resolves.toMatchObject({
			query: { general: { legaltitlechars: ' A-Za-z0-9' } },
		});
	});
});
