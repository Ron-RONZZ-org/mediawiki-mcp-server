import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsPlugin from 'ajv-formats';
import type { SharedContext, ToolContext } from '../../../runtime/context.ts';
import { logger } from '../../../runtime/logger.ts';
import { errorMessage } from '../../../errors/errorMessage.ts';

/** How long a live contract is served before a refresh is attempted. */
export const CONTRACT_TTL_MS = 5 * 60 * 1000;

/** How long a stale (last-known-good) contract serves before a refresh retry. */
export const CONTRACT_RETRY_MS = 30 * 1000;

/** Delays between background contract-prime retries after a failed startup prime. */
export const PRIME_RETRY_DELAYS_MS: readonly number[] = [10_000, 30_000, 120_000, 300_000];

// ajv-formats ships CommonJS (`module.exports = formatsPlugin`); Node's ESM
// interop hands back the callable itself, but its d.ts makes the default import
// look like a namespace, so narrow it back to the plugin signature.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- CJS/ESM interop narrowing (see above)
const addFormats = addFormatsPlugin as unknown as (ajv: Ajv2020) => Ajv2020;

/** The strict Ajv 2020 instance every live contract compiles against. */
export function createContractAjv(): Ajv2020 {
	const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
	addFormats(ajv);
	return ajv;
}

/** The directory holding the per-wiki last-known-good contract cache files. */
export function resolveContractCacheRoot(): string {
	const explicit = process.env.MCP_CONTRACT_CACHE_DIR;
	if (explicit !== undefined && explicit.trim() !== '') {
		return explicit.trim();
	}
	const proxyStore = process.env.MCP_OAUTH_PROXY_STORE_FILE;
	if (proxyStore !== undefined && proxyStore.trim() !== '') {
		return path.join(path.dirname(proxyStore.trim()), 'field-contracts');
	}
	const xdgState = process.env.XDG_STATE_HOME;
	const base =
		xdgState !== undefined && xdgState.trim() !== ''
			? xdgState.trim()
			: path.join(os.homedir(), '.local', 'state');
	return path.join(base, 'mediawiki-mcp', 'field-contracts');
}

export interface LiveContractEntry {
	readonly wikiKey: string;
	readonly hash: string;
	readonly fetchedAt: number;
	/** The compiled contract document; persisted as the last-known-good cache. */
	readonly contract: unknown;
	/** Last live-fetch attempt (success or failure); throttles stale retries. */
	lastAttempt: number;
	status: 'live' | 'stale';
}

export type LiveContractEnsureResult<TEntry extends LiveContractEntry> =
	| { ok: true; entry: TEntry }
	| { ok: false; message: string };

export interface LiveContractStoreOptions<TDocument, TEntry extends LiveContractEntry> {
	/** Human label used in error and log messages, e.g. "Field contract". */
	label: string;
	/** Wiki API action that serves the live contract. */
	action: string;
	/** Result key of the action's response payload. */
	resultKey: string;
	/** The contract version this client supports (rejects any other). */
	supportedVersion: string | number;
	/** Optional subdirectory under the shared contract cache root. */
	cacheSubdir?: string;
	compile: (
		wikiKey: string,
		document: TDocument,
		hash: string,
		fetchedAt: number,
		status: 'live' | 'stale',
	) => TEntry;
}

export interface LiveContractStore<TDocument, TEntry extends LiveContractEntry> {
	initCache(): string;
	ensure(ctx: ToolContext): Promise<LiveContractEnsureResult<TEntry>>;
	prime(ctx: SharedContext): Promise<void>;
	seedForTests(wikiKey: string, document: TDocument, status?: 'live' | 'stale'): TEntry;
	clearForTests(): void;
	entries(): readonly TEntry[];
	resolveCacheDir(): string;
}

interface ContractPayload {
	version?: unknown;
	hash?: unknown;
	contract?: unknown;
}

interface Requesting {
	request: (params: Record<string, string>) => Promise<unknown>;
}

/**
 * The shared live-contract mechanism: fetch an action's `{version, hash,
 * contract}` payload, compile it, serve from TTL cache, fall back to the disk
 * last-known-good as `stale`, and prime at startup with background retries.
 * A cold wiki with no last-known-good is reported unavailable.
 */
export function createLiveContractStore<TDocument, TEntry extends LiveContractEntry>(
	options: LiveContractStoreOptions<TDocument, TEntry>,
): LiveContractStore<TDocument, TEntry> {
	const entries = new Map<string, TEntry>();
	let loadedDisk = false;
	let cacheDir: string | undefined;

	function resolveCacheDir(): string {
		const root = resolveContractCacheRoot();
		return options.cacheSubdir === undefined || options.cacheSubdir === ''
			? root
			: path.join(root, options.cacheSubdir);
	}

	function cacheFile(wikiKey: string): string {
		const dir = cacheDir ?? resolveCacheDir();
		return path.join(dir, `${encodeURIComponent(wikiKey)}.json`);
	}

	function loadCacheFromDisk(dir: string): void {
		let files: string[];
		try {
			files = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
		} catch (error) {
			logger.warning(`${options.label} cache directory unreadable`, {
				dir,
				error: errorMessage(error),
			});
			return;
		}
		for (const file of files) {
			const full = path.join(dir, file);
			try {
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- cache file we wrote; shape checked below
				const raw = JSON.parse(fs.readFileSync(full, 'utf8')) as {
					schemaVersion?: number;
					wikiKey?: string;
					contractVersion?: string | number;
					hash?: string;
					fetchedAt?: number;
					contract?: TDocument;
				};
				if (
					raw.schemaVersion !== 1 ||
					typeof raw.wikiKey !== 'string' ||
					raw.contractVersion !== options.supportedVersion ||
					typeof raw.hash !== 'string' ||
					typeof raw.fetchedAt !== 'number' ||
					typeof raw.contract !== 'object' ||
					raw.contract === null
				) {
					logger.warning(`Ignoring incompatible ${options.label.toLowerCase()} cache file`, {
						file: full,
					});
					continue;
				}
				if (entries.has(raw.wikiKey)) {
					continue;
				}
				entries.set(
					raw.wikiKey,
					options.compile(raw.wikiKey, raw.contract, raw.hash, raw.fetchedAt, 'stale'),
				);
			} catch (error) {
				logger.warning(`Ignoring unreadable ${options.label.toLowerCase()} cache file`, {
					file: full,
					error: errorMessage(error),
				});
			}
		}
	}

	function ensureDiskLoaded(): void {
		if (loadedDisk) {
			return;
		}
		loadedDisk = true;
		const dir = resolveCacheDir();
		cacheDir = dir;
		loadCacheFromDisk(dir);
	}

	function persistContract(entry: TEntry): void {
		try {
			const dir = cacheDir ?? resolveCacheDir();
			fs.mkdirSync(dir, { recursive: true });
			const file = cacheFile(entry.wikiKey);
			const tmp = `${file}.${process.pid}.tmp`;
			const payload = {
				schemaVersion: 1,
				wikiKey: entry.wikiKey,
				contractVersion: options.supportedVersion,
				hash: entry.hash,
				fetchedAt: entry.fetchedAt,
				contract: entry.contract,
			};
			fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`);
			fs.renameSync(tmp, file);
		} catch (error) {
			logger.warning(`Could not persist ${options.label.toLowerCase()} cache`, {
				wiki: entry.wikiKey,
				error: errorMessage(error),
			});
		}
	}

	async function fetchAndInstall(mwn: Requesting, wikiKey: string): Promise<TEntry> {
		const raw = await mwn.request({
			action: options.action,
			formatversion: '2',
		});
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- API response payload; shape validated below
		const response = raw as Record<string, ContractPayload | undefined> | undefined;
		const payload = response?.[options.resultKey];
		if (payload === undefined || payload === null || typeof payload !== 'object') {
			throw new Error(
				`the wiki did not answer action=${options.action} — its LibreScienceTools version may predate it`,
			);
		}
		if (payload.version !== options.supportedVersion) {
			throw new Error(
				`contract version ${String(payload.version)} is not supported (this MCP supports ${String(options.supportedVersion)})`,
			);
		}
		if (typeof payload.hash !== 'string') {
			throw new Error(`action=${options.action} response carries no hash`);
		}
		if (typeof payload.contract !== 'object' || payload.contract === null) {
			throw new Error(`action=${options.action} response carries no contract`);
		}
		const compiled = options.compile(
			wikiKey,
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- contract shape validated by compile
			payload.contract as TDocument,
			payload.hash,
			Date.now(),
			'live',
		);
		entries.set(wikiKey, compiled);
		persistContract(compiled);
		return compiled;
	}

	function initCache(): string {
		const dir = resolveCacheDir();
		try {
			fs.mkdirSync(dir, { recursive: true });
			const probe = path.join(dir, `.probe-${process.pid}-${Date.now()}`);
			fs.writeFileSync(probe, 'ok');
			fs.unlinkSync(probe);
		} catch (error) {
			throw new Error(
				`${options.label} cache directory "${dir}" is not writable: ${errorMessage(error)}. ` +
					'Set MCP_CONTRACT_CACHE_DIR (or mount a writable volume at the default path).',
			);
		}
		cacheDir = dir;
		loadedDisk = true;
		loadCacheFromDisk(dir);
		logger.info(`${options.label} cache directory ready`, { dir });
		return dir;
	}

	async function ensure(ctx: ToolContext): Promise<LiveContractEnsureResult<TEntry>> {
		ensureDiskLoaded();
		const wikiKey = ctx.wiki.key;
		const now = Date.now();
		let entry = entries.get(wikiKey);
		if (
			entry !== undefined &&
			((entry.status === 'live' && now - entry.fetchedAt < CONTRACT_TTL_MS) ||
				(entry.status === 'stale' && now - entry.lastAttempt < CONTRACT_RETRY_MS))
		) {
			return { ok: true, entry };
		}
		try {
			const mwn = await ctx.mwn();
			entry = await fetchAndInstall(mwn, wikiKey);
			return { ok: true, entry };
		} catch (error) {
			if (entry !== undefined) {
				entry.status = 'stale';
				entry.lastAttempt = now;
				logger.warning(`${options.label} refresh failed; serving last known good`, {
					wiki: wikiKey,
					error: errorMessage(error),
				});
				return { ok: true, entry };
			}
			const message = `${options.label} unavailable for wiki "${wikiKey}": ${errorMessage(error)}.`;
			logger.error(`${options.label} fetch failed`, {
				wiki: wikiKey,
				error: errorMessage(error),
			});
			return { ok: false, message };
		}
	}

	function scheduleContractRetry(ctx: SharedContext, wikiKeys: readonly string[]): void {
		const attempt = async (remaining: readonly string[], round: number): Promise<void> => {
			const still: string[] = [];
			await Promise.all(
				remaining.map(async (wikiKey) => {
					try {
						const mwn = await ctx.mwnFor(wikiKey);
						await fetchAndInstall(mwn, wikiKey);
						logger.info(`${options.label} warmed on retry`, { wiki: wikiKey, round });
					} catch (error) {
						still.push(wikiKey);
						logger.warning(`${options.label} retry failed`, {
							wiki: wikiKey,
							round,
							error: errorMessage(error),
						});
					}
				}),
			);
			const nextDelay = PRIME_RETRY_DELAYS_MS[round + 1];
			if (still.length > 0 && nextDelay !== undefined) {
				const timer = setTimeout(() => {
					void attempt(still, round + 1);
				}, nextDelay);
				timer.unref?.();
			}
		};
		const firstDelay = PRIME_RETRY_DELAYS_MS[0];
		if (firstDelay === undefined) {
			return;
		}
		const timer = setTimeout(() => {
			void attempt(wikiKeys, 0);
		}, firstDelay);
		timer.unref?.();
	}

	async function prime(ctx: SharedContext): Promise<void> {
		ensureDiskLoaded();
		const keys = Object.keys(ctx.wikis.getAll());
		const timeoutMs = 5000;
		const failed: string[] = [];
		await Promise.all(
			keys.map(async (wikiKey) => {
				let timer: NodeJS.Timeout | undefined;
				try {
					const mwn = await ctx.mwnFor(wikiKey);
					const timeout = new Promise<never>((_resolve, reject) => {
						timer = setTimeout(
							() => reject(new Error(`timed out after ${timeoutMs}ms`)),
							timeoutMs,
						);
						timer.unref?.();
					});
					await Promise.race([fetchAndInstall(mwn, wikiKey), timeout]);
				} catch (error) {
					failed.push(wikiKey);
					const existing = entries.get(wikiKey);
					if (existing !== undefined) {
						existing.status = 'stale';
						existing.lastAttempt = Date.now();
					}
					logger.warning(`${options.label} unavailable at startup`, {
						wiki: wikiKey,
						error: errorMessage(error),
						lastKnownGood: existing !== undefined,
					});
				} finally {
					if (timer !== undefined) {
						clearTimeout(timer);
					}
				}
			}),
		);
		if (failed.length > 0) {
			scheduleContractRetry(ctx, failed);
		}
	}

	function seedForTests(
		wikiKey: string,
		document: TDocument,
		status: 'live' | 'stale' = 'live',
	): TEntry {
		const entry = options.compile(wikiKey, document, 'test-fixture', Date.now(), status);
		entries.set(wikiKey, entry);
		return entry;
	}

	function clearForTests(): void {
		entries.clear();
		loadedDisk = false;
		cacheDir = undefined;
		try {
			fs.rmSync(resolveCacheDir(), { recursive: true, force: true });
		} catch (error) {
			logger.debug(`${options.label} cache cleanup failed`, { error: errorMessage(error) });
		}
	}

	return {
		initCache,
		ensure,
		prime,
		seedForTests,
		clearForTests,
		entries: () => [...entries.values()],
		resolveCacheDir,
	};
}
