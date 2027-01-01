import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../runtime/logger.ts';
import { errorMessage } from '../errors/errorMessage.ts';
import { wikiKeyProblem, wikiKeyProblemMessage } from '../runtime/wikiKey.ts';

export interface WikiConfig {
	/**
	 * Corresponds to the $wgSitename setting in MediaWiki.
	 */
	sitename: string;
	/**
	 * Corresponds to the $wgServer setting in MediaWiki.
	 */
	server: string;
	/**
	 * Corresponds to the $wgArticlePath setting in MediaWiki.
	 */
	articlepath: string;
	/**
	 * Corresponds to the $wgScriptPath setting in MediaWiki.
	 */
	scriptpath: string;
	/**
	 * OAuth consumer token requested from Extension:OAuth.
	 * Used as a fallback when no Authorization header is supplied
	 * by the MCP client on the HTTP request.
	 */
	token?: string | ExecSecret | null;
	/**
	 * Username requested from Special:BotPasswords.
	 */
	username?: string | ExecSecret | null;
	/**
	 * Password requested from Special:BotPasswords.
	 */
	password?: string | ExecSecret | null;
	/**
	 * OAuth 2.0 client identifier registered at
	 * Special:OAuthConsumerRegistration/propose/oauth2 on this wiki.
	 * Presence opts the wiki into OAuth: HTTP transport advertises it in
	 * /.well-known/oauth-protected-resource, and stdio runtime triggers
	 * a browser-based login when no live token is stored.
	 * A public (PKCE) consumer needs no secret; set `oauth2ClientSecret` to use a
	 * confidential consumer (required for the proxy's upstream token refresh).
	 */
	oauth2ClientId?: string | null;
	/**
	 * OAuth 2.0 client secret for a CONFIDENTIAL upstream consumer. Optional: omit
	 * for a public (PKCE) consumer. MediaWiki requires client authentication on the
	 * refresh grant, so without a confidential consumer + this secret the hosted
	 * proxy cannot refresh the upstream token and a session ends when the upstream
	 * access token expires. Being a secret, prefer `${MCP_OAUTH2_CLIENT_SECRET}`
	 * substitution or the `MCP_OAUTH2_CLIENT_SECRET` env override over config.json.
	 */
	oauth2ClientSecret?: string | null;
	/**
	 * Public base URL of the wiki (e.g. https://wiki.example) used ONLY to build the
	 * browser-facing upstream OAuth authorize URL when the hosted proxy is enabled.
	 * Defaults to `server` when unset. Needed when `server` is an internal alias the
	 * user's browser cannot reach (e.g. http://mediawiki.svc).
	 */
	publicServer?: string | null;
	/**
	 * Fixed loopback port for the OAuth 2.0 callback during the stdio
	 * browser dance. Set this when the wiki's authorization server
	 * exact-matches the registered redirect URI — notably MediaWiki's
	 * Extension:OAuth, which does not honour RFC 8252 §7.3 loopback
	 * port flexibility for OAuth 2.0 consumers. The callback URL
	 * registered on the wiki must then be
	 * `http://127.0.0.1:<port>/oauth/callback`. When unset, the OS
	 * picks an ephemeral port (works only against AS that follow
	 * RFC 8252).
	 */
	oauth2CallbackPort?: number | null;
	/**
	 * If the wiki always requires auth to access.
	 * $wgGroupPermissions['*']['read'] = false; in MediaWiki
	 */
	private?: boolean;
	/**
	 * When true, write tools — every wiki-scoped tool that declares
	 * readOnlyHint: false — are rejected for this wiki by the per-call guard,
	 * and hidden from tools/list when no configured wiki is writable.
	 * Defaults to false.
	 */
	readOnly?: boolean;
	/**
	 * Short site label used in export-page-to-file file names
	 * (`<title>-<revision>-<siteLabel>-OUTLINE.wiki`). Defaults to the wiki's
	 * key in the `wikis` map when unset.
	 */
	siteLabel?: string | null;
	/**
	 * Change tag(s) applied to every write action made through this MCP
	 * server. The tag(s) must be registered and active on the wiki (see
	 * Special:Tags on the target wiki). If the tag is not applicable to
	 * the action, MediaWiki returns a badtags error and the write fails.
	 */
	tags?: string | string[] | null;
	/**
	 * Whether write actions made through this MCP server carry the
	 * `(via <tool> on MediaWiki MCP Server)` attribution suffix in their edit
	 * summary. Defaults to true. Set to false to drop the suffix, leaving only
	 * the caller-supplied comment — or an empty summary when none was given.
	 * A change tag (`tags`) keeps MCP edits identifiable without the suffix when
	 * you control the target wiki.
	 */
	attributeEdits?: boolean;
}

/**
 * The wiki fields safe to publish over MCP. Deliberately a `Pick`, not an
 * `Omit` of the known secrets: subtracting secrets means every field added to
 * `WikiConfig` later is published by default, which is how `oauth2ClientSecret`
 * came to be served to clients. Adding a field here must be a decision.
 */
export type PublicWikiConfig = Pick<
	WikiConfig,
	'sitename' | 'server' | 'articlepath' | 'scriptpath' | 'private' | 'readOnly'
>;

export interface Config {
	wikis: { [key: string]: WikiConfig };
	defaultWiki: string;
	/**
	 * When false, the `add-wiki` and `remove-wiki` tools are disabled, freezing
	 * the configured wiki set at startup. Defaults to true.
	 */
	allowWikiManagement?: boolean;
	/**
	 * Server-wide default for the per-call `humanForm` argument: when true,
	 * tools return the legacy human-readable outline strings instead of
	 * structured section objects. `MCP_HUMAN_FORM` overrides this key.
	 * Defaults to false.
	 */
	humanForm?: boolean;
	/**
	 * Absolute directories from which `upload-file` may read. Merged from
	 * `config.json` `uploadDirs` and the `MCP_UPLOAD_DIRS` env var. Each entry
	 * is canonicalised via `fs.realpathSync` at load. Empty → uploads disabled.
	 */
	uploadDirs: readonly string[];
	/**
	 * Absolute directories `fetch-media` may WRITE into. Merged from
	 * `config.json` `mediaDirs` and the `MCP_MEDIA_DIRS` env var; each entry is
	 * canonicalised via `fs.realpathSync` at load. The first entry receives the
	 * download. Empty → downloads disabled.
	 */
	mediaDirs: readonly string[];
}

export const defaultConfig: Config = {
	defaultWiki: 'en.wikipedia.org',
	humanForm: false,
	uploadDirs: [],
	mediaDirs: [],
	wikis: {
		'en.wikipedia.org': {
			sitename: 'Wikipedia',
			server: 'https://en.wikipedia.org',
			articlepath: '/wiki',
			scriptpath: '/w',
			token: null,
			private: false,
		},
		'localhost:8080': {
			sitename: 'Local MediaWiki Docker',
			server: 'http://localhost:8080',
			articlepath: '/wiki',
			scriptpath: '/w',
			token: null,
			private: false,
		},
	},
};

/**
 * A credential field whose value is produced by running an external command.
 * Validated at config load (see parseExecSecret); the command itself runs
 * lazily on first use of the wiki — see src/wikis/execSecret.ts.
 */
export interface ExecSecret {
	exec: {
		command: string;
		args: string[];
	};
}

/**
 * Whether a credential field is configured — i.e. carries a usable secret
 * source. True for a non-empty string and for an {exec:…} object; false for
 * an empty string, null, or undefined. Used to classify a wiki as having
 * static credentials without resolving (running) an exec-backed secret.
 */
export function isCredentialConfigured(value: string | ExecSecret | null | undefined): boolean {
	if (typeof value === 'string') {
		return value.length > 0;
	}
	return value !== null && value !== undefined;
}

const SECRET_FIELDS = ['token', 'username', 'password'] as const;
type SecretFieldName = (typeof SECRET_FIELDS)[number];

function isSecretField(name: string): name is SecretFieldName {
	return (SECRET_FIELDS as readonly string[]).includes(name);
}

function replaceEnvVars(value: string, env: NodeJS.ProcessEnv): string {
	return value.replace(/\$\{([^}]+)\}/g, (match, envVar: string) => {
		const envValue = env[envVar];
		return envValue !== undefined ? envValue : match;
	});
}

function replaceEnvVarsInObject(obj: unknown, env: NodeJS.ProcessEnv): unknown {
	if (typeof obj === 'string') {
		return replaceEnvVars(obj, env);
	}
	if (Array.isArray(obj)) {
		return obj.map((item) => replaceEnvVarsInObject(item, env));
	}
	if (obj !== null && typeof obj === 'object') {
		const result: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(obj)) {
			result[key] = replaceEnvVarsInObject(value, env);
		}
		return result;
	}
	return obj;
}

function resolveSecretField(
	raw: unknown,
	wikiKey: string,
	fieldName: SecretFieldName,
	env: NodeJS.ProcessEnv,
): string | ExecSecret | null | undefined {
	if (raw === null || raw === undefined) {
		return raw;
	}
	if (typeof raw === 'string') {
		if (raw.includes('${')) {
			const substituted = replaceEnvVars(raw, env);
			const unresolved = substituted.match(/\$\{([^}]+)\}/);
			if (unresolved) {
				throw new Error(
					`Config error: environment variable "${unresolved[1]}" referenced by wikis.${wikiKey}.${fieldName} is not set`,
				);
			}
			return substituted;
		}
		if (raw !== '') {
			logger.warning(
				`wikis.${wikiKey}.${fieldName} contains a plaintext credential. Prefer \${VAR} or an {exec: …} object. See README.`,
			);
		}
		return raw;
	}
	if (typeof raw === 'object' && !Array.isArray(raw)) {
		return parseExecSecret(raw, `wikis.${wikiKey}.${fieldName}`);
	}
	throw new Error(
		`Config error: wikis.${wikiKey}.${fieldName} must be a string, null, or an {exec: …} object`,
	);
}

function parseExecSecret(raw: unknown, fieldPath: string): ExecSecret {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		throw new Error(`Config error: ${fieldPath} must be a string, null, or an {exec: …} object`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	const src = raw as { exec?: unknown };
	if (typeof src.exec !== 'object' || src.exec === null || Array.isArray(src.exec)) {
		throw new Error(`Config error: ${fieldPath} must be a string, null, or an {exec: …} object`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	const exec = src.exec as { command?: unknown; args?: unknown };
	if (typeof exec.command !== 'string' || exec.command === '') {
		throw new Error(`Config error: ${fieldPath}.exec.command must be a non-empty string`);
	}
	if (
		exec.args !== undefined &&
		(!Array.isArray(exec.args) || !exec.args.every((a) => typeof a === 'string'))
	) {
		throw new Error(`Config error: ${fieldPath}.exec.args must be an array of strings`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	return { exec: { command: exec.command, args: (exec.args as string[]) ?? [] } };
}

/** A directory list that is read in the config file and overridden/extended from the env. */
interface DirSpec {
	/** Config-file key and the name used in error messages. */
	readonly key: string;
	/** Environment variable carrying a `:`-separated list of absolute paths. */
	readonly envVar: string;
	/** Noun for the "Ensure the directory exists" sentence. */
	readonly noun: string;
}

const UPLOAD_DIRS: DirSpec = { key: 'uploadDirs', envVar: 'MCP_UPLOAD_DIRS', noun: 'upload' };
const MEDIA_DIRS: DirSpec = { key: 'mediaDirs', envVar: 'MCP_MEDIA_DIRS', noun: 'media' };

function resolveUploadDirs(
	rawFromConfig: unknown,
	env: NodeJS.ProcessEnv,
	realpath: (path: string) => string,
): readonly string[] {
	return resolveDirs(rawFromConfig, env, realpath, UPLOAD_DIRS);
}

function resolveMediaDirs(
	rawFromConfig: unknown,
	env: NodeJS.ProcessEnv,
	realpath: (path: string) => string,
): readonly string[] {
	return resolveDirs(rawFromConfig, env, realpath, MEDIA_DIRS);
}

function resolveDirs(
	rawFromConfig: unknown,
	env: NodeJS.ProcessEnv,
	realpath: (path: string) => string,
	spec: DirSpec,
): readonly string[] {
	const fromConfig: string[] = [];
	if (rawFromConfig !== undefined) {
		if (!Array.isArray(rawFromConfig)) {
			throw new Error(`Config error: ${spec.key} must be an array of strings`);
		}
		for (const entry of rawFromConfig) {
			if (typeof entry !== 'string') {
				throw new Error(`Config error: ${spec.key} entries must be strings`);
			}
			if (!path.isAbsolute(entry)) {
				throw new Error(`Config error: ${spec.key} entry "${entry}" must be absolute`);
			}
			fromConfig.push(entry);
		}
	}

	const envRaw = env[spec.envVar];
	const fromEnv: string[] = [];
	if (envRaw) {
		for (const entry of envRaw.split(':')) {
			if (entry === '') {
				continue;
			}
			if (!path.isAbsolute(entry)) {
				throw new Error(`Config error: ${spec.envVar} entry "${entry}" must be absolute`);
			}
			fromEnv.push(entry);
		}
	}

	const canonicalised: string[] = [];
	for (const raw of [...fromEnv, ...fromConfig]) {
		let canonical: string;
		try {
			canonical = realpath(raw);
		} catch (err) {
			throw new Error(
				`Config error: ${spec.noun} directory "${raw}" cannot be resolved (${errorMessage(err)}). Ensure the directory exists before starting the server.`,
			);
		}
		if (!canonicalised.includes(canonical)) {
			canonicalised.push(canonical);
		}
	}
	return canonicalised;
}

function resolveWiki(raw: unknown, wikiKey: string, env: NodeJS.ProcessEnv): WikiConfig {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		throw new Error(`Config error: wikis.${wikiKey} must be an object`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	const src = raw as Record<string, unknown>;
	const resolved: Record<string, unknown> = {};
	for (const [fieldKey, fieldValue] of Object.entries(src)) {
		if (isSecretField(fieldKey)) {
			resolved[fieldKey] = resolveSecretField(fieldValue, wikiKey, fieldKey, env);
		} else {
			resolved[fieldKey] = replaceEnvVarsInObject(fieldValue, env);
		}
	}
	if (resolved.readOnly !== undefined && typeof resolved.readOnly !== 'boolean') {
		throw new Error(`Config error: wikis.${wikiKey}.readOnly must be a boolean`);
	}
	if (
		resolved.siteLabel !== undefined &&
		resolved.siteLabel !== null &&
		typeof resolved.siteLabel !== 'string'
	) {
		throw new Error(`Config error: wikis.${wikiKey}.siteLabel must be a string`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	return resolved as unknown as WikiConfig;
}

/**
 * `env` supplies the `${VAR}` substitutions and the env-var overrides; `realpath`
 * canonicalises the upload directories.
 */
export function parseConfig(
	text: string,
	env: NodeJS.ProcessEnv,
	realpath: (path: string) => string,
): Config {
	const parsed: unknown = JSON.parse(text);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new Error('Config error: config.json must be an object');
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- post-JSON.parse boundary; ajv-validated WikiConfig parsing is a separate follow-up
	const p = parsed as Record<string, unknown>;
	const defaultWiki = typeof p.defaultWiki === 'string' ? replaceEnvVars(p.defaultWiki, env) : '';
	const allowWikiManagement =
		typeof p.allowWikiManagement === 'boolean' ? p.allowWikiManagement : undefined;
	const humanForm = resolveHumanForm(p.humanForm, env);
	const uploadDirs = resolveUploadDirs(p.uploadDirs, env, realpath);
	const mediaDirs = resolveMediaDirs(p.mediaDirs, env, realpath);
	const rawWikis = p.wikis;
	if (typeof rawWikis !== 'object' || rawWikis === null || Array.isArray(rawWikis)) {
		return { defaultWiki, wikis: {}, allowWikiManagement, humanForm, uploadDirs, mediaDirs };
	}
	const wikis: Record<string, WikiConfig> = {};
	for (const [key, rawWiki] of Object.entries(rawWikis)) {
		const problem = wikiKeyProblem(key);
		if (problem !== undefined) {
			throw new Error(`Config error: wiki key "${key}" ${wikiKeyProblemMessage(problem)}`);
		}
		wikis[key] = resolveWiki(rawWiki, key, env);
	}
	applyOAuth2ClientIdOverride(wikis, defaultWiki, env);
	applyOAuth2ClientSecretOverride(wikis, defaultWiki, env);
	return { defaultWiki, wikis, allowWikiManagement, humanForm, uploadDirs, mediaDirs };
}

const BOOLEAN_TRUE = new Set(['1', 'true', 'yes', 'on']);
const BOOLEAN_FALSE = new Set(['0', 'false', 'no', 'off']);

/**
 * Resolves the server-wide `humanForm` default: the `humanForm` config key,
 * overridden by the `MCP_HUMAN_FORM` environment variable. A value that is not
 * a recognised boolean is a config error rather than a silent default.
 */
function resolveHumanForm(fromConfig: unknown, env: NodeJS.ProcessEnv): boolean {
	if (fromConfig !== undefined && typeof fromConfig !== 'boolean') {
		throw new Error('Config error: humanForm must be a boolean');
	}
	let value = fromConfig === true;
	const envRaw = env.MCP_HUMAN_FORM;
	if (envRaw !== undefined && envRaw.trim() !== '') {
		const normalized = envRaw.trim().toLowerCase();
		if (BOOLEAN_TRUE.has(normalized)) {
			value = true;
		} else if (BOOLEAN_FALSE.has(normalized)) {
			value = false;
		} else {
			throw new Error(`Config error: MCP_HUMAN_FORM must be true or false, got "${envRaw}"`);
		}
	}
	return value;
}

/**
 * `MCP_OAUTH2_CLIENT_ID` overrides the DEFAULT wiki's `oauth2ClientId`. The id is
 * generated by the wiki when its OAuth2 consumer is registered, so it isn't known
 * until deploy time; this lets a deployment supply it via the environment —
 * alongside `MCP_PUBLIC_URL` / `MCP_OAUTH_JWT_SIGNING_KEY` — instead of baking it
 * into config.json. The env value wins over the file; a blank value is ignored so
 * it can't blank out a configured id.
 */
function applyOAuth2ClientIdOverride(
	wikis: Record<string, WikiConfig>,
	defaultWiki: string,
	env: NodeJS.ProcessEnv,
): void {
	const fromEnv = env.MCP_OAUTH2_CLIENT_ID?.trim();
	if (fromEnv && wikis[defaultWiki]) {
		wikis[defaultWiki].oauth2ClientId = fromEnv;
	}
}

/**
 * `MCP_OAUTH2_CLIENT_SECRET` overrides the DEFAULT wiki's `oauth2ClientSecret`,
 * mirroring the client-id override. A confidential consumer's secret is deploy-time
 * data best kept out of config.json; the env value wins over the file and a blank
 * value is ignored so it can't blank out a configured secret.
 */
function applyOAuth2ClientSecretOverride(
	wikis: Record<string, WikiConfig>,
	defaultWiki: string,
	env: NodeJS.ProcessEnv,
): void {
	const fromEnv = env.MCP_OAUTH2_CLIENT_SECRET?.trim();
	if (fromEnv && wikis[defaultWiki]) {
		wikis[defaultWiki].oauth2ClientSecret = fromEnv;
	}
}

export function loadConfigFromFile(): Config {
	const configPath = process.env.CONFIG || 'config.json';
	if (!fs.existsSync(configPath)) {
		if (process.env.CONFIG) {
			logger.warning(
				`CONFIG points at "${configPath}", which does not exist. Falling back to the built-in default configuration (English Wikipedia). A relative path resolves against the server's working directory.`,
			);
		}
		return {
			...defaultConfig,
			humanForm: resolveHumanForm(undefined, process.env),
			uploadDirs: resolveUploadDirs(undefined, process.env, fs.realpathSync),
			mediaDirs: resolveMediaDirs(undefined, process.env, fs.realpathSync),
		};
	}
	return parseConfig(fs.readFileSync(configPath, 'utf-8'), process.env, fs.realpathSync);
}
