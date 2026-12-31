import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	CONTENT_PATH_MAX_BYTES,
	hashText,
	readContentPath,
	resolveContentField,
	resolveRequiredText,
} from '../../src/services/contentSource.ts';

let root: string;
let outside: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-content-root-'));
	outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-content-outside-'));
});

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
	fs.rmSync(outside, { recursive: true, force: true });
});

describe('readContentPath', () => {
	it('reads a UTF-8 file with its byte count and SHA-256', () => {
		const file = path.join(root, 'page.html');
		fs.writeFileSync(file, '<!DOCTYPE html>\n');

		const result = readContentPath(file, [root]);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.content.text).toBe('<!DOCTYPE html>\n');
		expect(result.content.bytes).toBe(16);
		expect(result.content.sha256).toBe(hashText('<!DOCTYPE html>\n').sha256);
	});

	it('refuses a relative path', () => {
		const result = readContentPath('page.html', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('absolute');
	});

	it('refuses a path outside every allowed root', () => {
		const file = path.join(outside, 'secret.txt');
		fs.writeFileSync(file, 'nope');

		const result = readContentPath(file, [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('outside the allowed content roots');
	});

	it('refuses a symlink that escapes its root', () => {
		const file = path.join(outside, 'secret.txt');
		fs.writeFileSync(file, 'nope');
		const link = path.join(root, 'link.txt');
		fs.symlinkSync(file, link);

		expect(readContentPath(link, [root]).ok).toBe(false);
	});

	it('refuses a missing file', () => {
		expect(readContentPath(path.join(root, 'absent.txt'), [root]).ok).toBe(false);
	});

	it('refuses a directory', () => {
		const result = readContentPath(root, [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('not a regular file');
	});

	it('refuses bytes that are not valid UTF-8', () => {
		const file = path.join(root, 'bad.bin');
		fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0xfd]));

		const result = readContentPath(file, [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('not valid UTF-8');
	});

	it('refuses a file above the size cap', () => {
		const file = path.join(root, 'big.txt');
		fs.writeFileSync(file, Buffer.alloc(CONTENT_PATH_MAX_BYTES + 1, 0x61));

		const result = readContentPath(file, [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('the limit is');
	});
});

describe('resolveRequiredText', () => {
	it('accepts the inline text and hashes it', () => {
		const result = resolveRequiredText('Hello', undefined, 'source');

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.content.text).toBe('Hello');
		expect(result.content.bytes).toBe(5);
	});

	it('refuses both the inline text and sourcePath', () => {
		const result = resolveRequiredText('Hello', '/veramiko/x.txt', 'source');

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('not both');
	});

	it('refuses neither', () => {
		const result = resolveRequiredText(undefined, undefined, 'source');

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.message).toContain('required');
	});
});

describe('resolveContentField', () => {
	it('leaves an omitted content undefined instead of failing', () => {
		const result = resolveContentField(undefined, undefined);

		expect(result).toEqual({ ok: true, content: undefined });
	});

	it('reads the file named by sourcePath', () => {
		vi.stubEnv('MCP_CONTENT_ROOTS', root);
		try {
			const file = path.join(root, 'content.txt');
			fs.writeFileSync(file, 'x => x');

			const result = resolveContentField(undefined, file);

			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.content?.text).toBe('x => x');
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('refuses both content and sourcePath', () => {
		expect(resolveContentField('inline', '/tmp/x').ok).toBe(false);
	});
});
