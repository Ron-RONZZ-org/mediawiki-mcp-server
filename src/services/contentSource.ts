import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { errorMessage } from '../errors/errorMessage.ts';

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
	const allowed = roots.map(canonicalRoot);
	const inside = allowed.some((root) => real === root || real.startsWith(root + path.sep));
	if (!inside) {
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
