import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { errorMessage } from '../errors/errorMessage.ts';
import { isErrnoException } from '../errors/isErrnoException.ts';

/** Largest file a sourcePath argument accepts, in bytes (2 MiB). */
export const CONTENT_PATH_MAX_BYTES = 2 * 1024 * 1024;

/** The default allow-root for sourcePath when MCP_CONTENT_ROOTS is unset. */
export const DEFAULT_CONTENT_ROOT = '/veramiko';

export interface ContentText {
	readonly text: string;
	readonly bytes: number;
	readonly sha256: string;
}

export type ContentTextResult = { ok: true; content: ContentText } | { ok: false; message: string };

/** The allow-roots for sourcePath: MCP_CONTENT_ROOTS (colon-separated), or /veramiko. */
export function contentRoots(): string[] {
	const raw = process.env.MCP_CONTENT_ROOTS;
	if (raw === undefined || raw.trim() === '') {
		return [DEFAULT_CONTENT_ROOT];
	}
	return raw
		.split(':')
		.map((entry) => entry.trim())
		.filter((entry) => entry !== '');
}

function canonicalRoot(root: string): string {
	try {
		return fs.realpathSync(root);
	} catch {
		return path.resolve(root);
	}
}

/** Whether `realPath` (already symlink-resolved) lies inside one of the allow-roots. */
function insideRoots(realPath: string, roots: readonly string[]): boolean {
	const allowed = roots.map(canonicalRoot);
	return allowed.some((root) => realPath === root || realPath.startsWith(root + path.sep));
}

/** The nearest ancestor of `target` that exists (or `target` itself). */
function nearestExistingAncestor(target: string): string {
	let current = target;
	for (;;) {
		if (fs.existsSync(current)) {
			return current;
		}
		const parent = path.dirname(current);
		if (parent === current) {
			return current;
		}
		current = parent;
	}
}

/** Byte length and SHA-256 of a UTF-8 string. */
export function hashText(text: string): { bytes: number; sha256: string } {
	const buffer = Buffer.from(text, 'utf8');
	return {
		bytes: buffer.length,
		sha256: createHash('sha256').update(buffer).digest('hex'),
	};
}

/**
 * Reads a local file for a `sourcePath` argument. The path must be absolute,
 * resolve (after symlinks) inside one of the allow-roots, be a regular UTF-8
 * file no larger than CONTENT_PATH_MAX_BYTES. Returns the text together with
 * its byte length and SHA-256 so a caller can verify the transfer.
 */
export function readContentPath(
	sourcePath: string,
	roots: readonly string[] = contentRoots(),
): ContentTextResult {
	if (!path.isAbsolute(sourcePath)) {
		return { ok: false, message: `sourcePath "${sourcePath}" must be an absolute path.` };
	}
	let real: string;
	try {
		real = fs.realpathSync(sourcePath);
	} catch (error) {
		return {
			ok: false,
			message: `sourcePath "${sourcePath}" does not exist (${errorMessage(error)}).`,
		};
	}
	if (!insideRoots(real, roots)) {
		return {
			ok: false,
			message:
				`sourcePath "${sourcePath}" resolves outside the allowed content roots (${roots.join(', ')}); ` +
				'set MCP_CONTENT_ROOTS to widen them.',
		};
	}
	let stat: fs.Stats;
	try {
		stat = fs.statSync(real);
	} catch (error) {
		return {
			ok: false,
			message: `sourcePath "${sourcePath}" cannot be read (${errorMessage(error)}).`,
		};
	}
	if (!stat.isFile()) {
		return { ok: false, message: `sourcePath "${sourcePath}" is not a regular file.` };
	}
	if (stat.size > CONTENT_PATH_MAX_BYTES) {
		return {
			ok: false,
			message: `sourcePath "${sourcePath}" is ${stat.size} bytes; the limit is ${CONTENT_PATH_MAX_BYTES}.`,
		};
	}
	let buffer: Buffer;
	try {
		buffer = fs.readFileSync(real);
	} catch (error) {
		return {
			ok: false,
			message: `sourcePath "${sourcePath}" cannot be read (${errorMessage(error)}).`,
		};
	}
	if (buffer.length > CONTENT_PATH_MAX_BYTES) {
		return {
			ok: false,
			message: `sourcePath "${sourcePath}" is ${buffer.length} bytes; the limit is ${CONTENT_PATH_MAX_BYTES}.`,
		};
	}
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
	} catch {
		return { ok: false, message: `sourcePath "${sourcePath}" is not valid UTF-8 text.` };
	}
	return {
		ok: true,
		content: {
			text,
			bytes: buffer.length,
			sha256: createHash('sha256').update(buffer).digest('hex'),
		},
	};
}

/** A file written by `writeContentPath`, with the digest of what it holds. */
export interface ContentFile {
	readonly path: string;
	readonly bytes: number;
	readonly sha256: string;
}

/** Why writing exported content failed; the tool maps it to an error category. */
export type ContentFileFailureReason = 'path' | 'size' | 'exists' | 'io';

export type ContentFileResult =
	| { ok: true; file: ContentFile }
	| { ok: false; message: string; reason: ContentFileFailureReason };

export type ContentDirResult =
	| { ok: true; dir: string }
	| { ok: false; message: string; reason: 'path' | 'io' };

/**
 * Resolves a directory to write exported content into. The path must be
 * absolute and, after resolving symlinks, inside one of the allow-roots; the
 * directory itself need not exist yet. Returns its canonical path.
 */
export function resolveContentOutputDir(
	outputDir: string,
	roots: readonly string[] = contentRoots(),
): ContentDirResult {
	if (!path.isAbsolute(outputDir)) {
		return {
			ok: false,
			reason: 'path',
			message: `outputDir "${outputDir}" must be an absolute path.`,
		};
	}
	const resolved = path.resolve(outputDir);
	const ancestor = nearestExistingAncestor(resolved);
	let realAncestor: string;
	try {
		realAncestor = fs.realpathSync(ancestor);
	} catch (error) {
		return {
			ok: false,
			reason: 'io',
			message: `outputDir "${outputDir}" cannot be resolved (${errorMessage(error)}).`,
		};
	}
	const remainder = path.relative(ancestor, resolved);
	const dir = remainder === '' ? realAncestor : path.resolve(realAncestor, remainder);
	if (!insideRoots(dir, roots)) {
		return {
			ok: false,
			reason: 'path',
			message:
				`outputDir "${outputDir}" resolves outside the allowed content roots (${roots.join(', ')}); ` +
				'set MCP_CONTENT_ROOTS to widen them.',
		};
	}
	let existing: fs.Stats | undefined;
	try {
		existing = fs.statSync(dir);
	} catch {
		existing = undefined;
	}
	if (existing !== undefined && !existing.isDirectory()) {
		return {
			ok: false,
			reason: 'path',
			message: `outputDir "${outputDir}" exists and is not a directory.`,
		};
	}
	return { ok: true, dir };
}

/**
 * Writes `text` to `targetPath` inside an allow-root, creating missing parent
 * directories. The write is atomic (temp file + hard link) and never clobbers:
 * a target that already holds the same bytes succeeds, a target holding
 * different bytes is refused. The file is capped at CONTENT_PATH_MAX_BYTES, the
 * same limit `readContentPath` accepts, so anything written here can be read
 * back as a `sourcePath`.
 */
export function writeContentPath(
	targetPath: string,
	text: string,
	roots: readonly string[] = contentRoots(),
): ContentFileResult {
	if (!path.isAbsolute(targetPath)) {
		return {
			ok: false,
			reason: 'path',
			message: `output path "${targetPath}" must be an absolute path.`,
		};
	}
	const target = path.resolve(targetPath);
	const name = path.basename(target);
	if (name === '' || name === '.' || name === '..') {
		return { ok: false, reason: 'path', message: `output path "${targetPath}" names no file.` };
	}
	const digest = hashText(text);
	if (digest.bytes > CONTENT_PATH_MAX_BYTES) {
		return {
			ok: false,
			reason: 'size',
			message: `output file "${targetPath}" would be ${digest.bytes} bytes; the limit is ${CONTENT_PATH_MAX_BYTES}.`,
		};
	}
	const dirResult = resolveContentOutputDir(path.dirname(target), roots);
	if (!dirResult.ok) {
		return dirResult;
	}
	const dirExisted = fs.existsSync(dirResult.dir);
	let realDir: string;
	try {
		fs.mkdirSync(dirResult.dir, { recursive: true });
		realDir = fs.realpathSync(dirResult.dir);
		if (!dirExisted) {
			// The content roots are shared with the client (e.g. /veramiko is
			// /tmp/veramiko in opencode), so a directory this server creates must
			// stay writable by it: an exported file is meant to be edited in place.
			fs.chmodSync(realDir, 0o777);
		}
	} catch (error) {
		return {
			ok: false,
			reason: 'io',
			message: `output directory "${path.dirname(targetPath)}" cannot be created (${errorMessage(error)}).`,
		};
	}
	if (!insideRoots(realDir, roots)) {
		return {
			ok: false,
			reason: 'path',
			message:
				`output path "${targetPath}" resolves outside the allowed content roots (${roots.join(', ')}); ` +
				'set MCP_CONTENT_ROOTS to widen them.',
		};
	}
	const filePath = path.join(realDir, name);
	const existing = existingContentFile(filePath, digest);
	if (existing !== undefined) {
		return existing;
	}
	const temp = path.join(realDir, `.${name}.tmp-${process.pid}-${randomUUID()}`);
	try {
		fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o666 });
		// writeFileSync's mode is masked by the process umask; a client editing
		// the exported file in place needs write access, so set it explicitly.
		fs.chmodSync(temp, 0o666);
		try {
			fs.linkSync(temp, filePath);
		} catch (error) {
			if (isErrnoException(error) && error.code === 'EEXIST') {
				const raced = existingContentFile(filePath, digest);
				if (raced !== undefined) {
					return raced;
				}
			}
			throw error;
		}
		return { ok: true, file: { path: filePath, bytes: digest.bytes, sha256: digest.sha256 } };
	} catch (error) {
		return {
			ok: false,
			reason: 'io',
			message: `output file "${targetPath}" cannot be written (${errorMessage(error)}).`,
		};
	} finally {
		if (fs.existsSync(temp)) {
			fs.rmSync(temp, { force: true });
		}
	}
}

/** The outcome for a target path that already exists: same bytes, or a refusal. */
function existingContentFile(
	filePath: string,
	digest: { bytes: number; sha256: string },
): ContentFileResult | undefined {
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(filePath);
	} catch {
		return undefined;
	}
	if (!stat.isFile()) {
		return {
			ok: false,
			reason: 'exists',
			message: `output path "${filePath}" exists and is not a regular file.`,
		};
	}
	let current: Buffer;
	try {
		current = fs.readFileSync(filePath);
	} catch (error) {
		return {
			ok: false,
			reason: 'io',
			message: `existing file "${filePath}" cannot be read (${errorMessage(error)}).`,
		};
	}
	const sha256 = createHash('sha256').update(current).digest('hex');
	if (sha256 === digest.sha256) {
		return { ok: true, file: { path: filePath, bytes: current.length, sha256 } };
	}
	return {
		ok: false,
		reason: 'exists',
		message:
			`output path "${filePath}" already exists with different content; ` +
			'choose another outputDir rather than overwriting a file this export did not write.',
	};
}

/** Like resolveTextArg, but a text must be supplied (inline or by sourcePath). */
export function resolveRequiredText(
	inline: string | undefined,
	sourcePath: string | undefined,
	inlineName: string,
	roots?: readonly string[],
): ContentTextResult {
	if (inline !== undefined && sourcePath !== undefined) {
		return { ok: false, message: `Pass ${inlineName} or sourcePath, not both.` };
	}
	if (sourcePath !== undefined) {
		return readContentPath(sourcePath, roots);
	}
	if (inline === undefined) {
		return { ok: false, message: `Either ${inlineName} or sourcePath is required.` };
	}
	const { bytes, sha256 } = hashText(inline);
	return { ok: true, content: { text: inline, bytes, sha256 } };
}

/**
 * Resolves a contract tool's `content` field when a caller may pass either the
 * inline string or a `sourcePath` file. Both → refusal; neither → content
 * undefined (the contract validator decides whether it was required).
 */
export function resolveContentField(inline: unknown, sourcePath: unknown): OptionalTextResult {
	if (inline !== undefined && typeof inline !== 'string') {
		return { ok: false, message: 'content must be a string.' };
	}
	if (sourcePath !== undefined && typeof sourcePath !== 'string') {
		return { ok: false, message: 'sourcePath must be a string.' };
	}
	return resolveTextArg(inline, sourcePath, { inlineName: 'content', required: false });
}

export type OptionalTextResult =
	| { ok: true; content: ContentText | undefined }
	| { ok: false; message: string };

/**
 * Resolves a text argument supplied either inline or through `sourcePath`.
 * Refuses both at once. With `required: false` neither may be omitted.
 */
export function resolveTextArg(
	inline: string | undefined,
	sourcePath: string | undefined,
	options: { inlineName: string; required: boolean; roots?: readonly string[] },
): OptionalTextResult {
	if (inline !== undefined && sourcePath !== undefined) {
		return { ok: false, message: `Pass ${options.inlineName} or sourcePath, not both.` };
	}
	if (sourcePath !== undefined) {
		return readContentPath(sourcePath, options.roots);
	}
	if (inline === undefined) {
		if (options.required) {
			return { ok: false, message: `Either ${options.inlineName} or sourcePath is required.` };
		}
		return { ok: true, content: undefined };
	}
	const { bytes, sha256 } = hashText(inline);
	return { ok: true, content: { text: inline, bytes, sha256 } };
}
