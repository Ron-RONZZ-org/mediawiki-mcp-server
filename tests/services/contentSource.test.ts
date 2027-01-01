import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	CONTENT_PATH_MAX_BYTES,
	hashText,
	readContentPath,
	resolveContentField,
	resolveContentOutputDir,
	resolveRequiredText,
	writeContentPath,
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

describe('resolveContentOutputDir', () => {
	it('resolves a directory under an allowed root that does not exist yet', () => {
		const result = resolveContentOutputDir(path.join(root, 'session-1'), [root]);

		expect(result).toEqual({ ok: true, dir: path.join(fs.realpathSync(root), 'session-1') });
	});

	it('refuses a relative directory', () => {
		const result = resolveContentOutputDir('session-1', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(result.message).toContain('absolute');
	});

	it('refuses a directory outside every allowed root', () => {
		const result = resolveContentOutputDir(path.join(outside, 'session-1'), [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(result.message).toContain('outside the allowed content roots');
	});

	it('refuses a symlinked directory that escapes its root', () => {
		const link = path.join(root, 'escape');
		fs.symlinkSync(outside, link);

		const result = resolveContentOutputDir(path.join(link, 'session-1'), [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
	});

	it('refuses a path that exists as a regular file', () => {
		const file = path.join(root, 'not-a-dir');
		fs.writeFileSync(file, 'x');

		const result = resolveContentOutputDir(file, [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(result.message).toContain('not a directory');
	});
});

describe('writeContentPath', () => {
	it('writes a UTF-8 file with its byte count and SHA-256, creating parent directories', () => {
		const target = path.join(root, 'session-1', 'nested', 'page.wiki');

		const result = writeContentPath(target, '== History ==\n', [root]);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.file.path).toBe(target);
		expect(result.file.bytes).toBe(hashText('== History ==\n').bytes);
		expect(result.file.sha256).toBe(hashText('== History ==\n').sha256);
		expect(fs.readFileSync(target, 'utf8')).toBe('== History ==\n');
		// Shared with the client: files are editable in place and a directory this
		// server creates stays writable by it.
		expect(fs.statSync(target).mode & 0o777).toBe(0o666);
		expect(fs.statSync(path.dirname(target)).mode & 0o777).toBe(0o777);
	});

	it('accepts an existing file that already holds the same bytes', () => {
		const target = path.join(root, 'page.wiki');
		fs.writeFileSync(target, 'same');

		const result = writeContentPath(target, 'same', [root]);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.file.path).toBe(target);
	});

	it('refuses to overwrite a file that holds different bytes', () => {
		const target = path.join(root, 'page.wiki');
		fs.writeFileSync(target, 'old contents');

		const result = writeContentPath(target, 'new contents', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('exists');
		expect(result.message).toContain('different content');
		expect(fs.readFileSync(target, 'utf8')).toBe('old contents');
	});

	it('refuses a relative path', () => {
		const result = writeContentPath('page.wiki', 'x', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(result.message).toContain('absolute');
	});

	it('refuses a path outside every allowed root', () => {
		const result = writeContentPath(path.join(outside, 'page.wiki'), 'x', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(fs.existsSync(path.join(outside, 'page.wiki'))).toBe(false);
	});

	it('refuses a symlinked directory that escapes its root', () => {
		const link = path.join(root, 'escape');
		fs.symlinkSync(outside, link);

		const result = writeContentPath(path.join(link, 'page.wiki'), 'x', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('path');
		expect(fs.existsSync(path.join(outside, 'page.wiki'))).toBe(false);
	});

	it('refuses text over the CONTENT_PATH_MAX_BYTES cap and writes nothing', () => {
		const target = path.join(root, 'big.wiki');

		const result = writeContentPath(target, 'x'.repeat(CONTENT_PATH_MAX_BYTES + 1), [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('size');
		expect(fs.existsSync(target)).toBe(false);
	});

	it('refuses a target that is a directory', () => {
		const target = path.join(root, 'dir.wiki');
		fs.mkdirSync(target);

		const result = writeContentPath(target, 'x', [root]);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.reason).toBe('exists');
	});
});
