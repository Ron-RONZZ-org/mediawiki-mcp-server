import { mkdtemp, readFile, rm as rmDir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../src/outbound/httpFetch.ts', async () => {
	const actual = await vi.importActual<typeof import('../../src/outbound/httpFetch.ts')>(
		'../../src/outbound/httpFetch.ts',
	);
	return { ...actual, fetchFileBytes: vi.fn() };
});

import type { CallToolResult, ImageContent, TextContent } from '@modelcontextprotocol/server';
import {
	fetchFileBytes,
	FileTooLargeError,
	HttpStatusError,
} from '../../src/outbound/httpFetch.ts';
import { SsrfValidationError } from '../../src/outbound/ssrfGuard.ts';
import { fetchMedia } from '../../src/tools/fetch-media.ts';
import { dispatch } from '../../src/runtime/dispatcher.ts';
import { fakeContext } from '../helpers/fakeContext.ts';
import { MediaDirsImpl } from '../../src/wikis/mediaDirs.ts';

const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	Buffer.from([0, 0, 0, 13]),
	Buffer.from('IHDR', 'latin1'),
	Buffer.from([0, 0, 0x03, 0x20]), // 800
	Buffer.from([0, 0, 0x02, 0x58]), // 600
]);

const URL = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foo.png/800px-Foo.png';

let dir = '';

function ctxWith(mediaDirs = new MediaDirsImpl([dir])) {
	return fakeContext({ mediaDirs });
}

function run(args: Record<string, unknown>, ctx = ctxWith()): Promise<CallToolResult> {
	return dispatch(fetchMedia, ctx)(args as never);
}

function text(result: CallToolResult): string {
	return (result.content[0] as TextContent).text;
}

describe('fetch-media', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		dir = await mkdtemp(join(tmpdir(), 'fetch-media-'));
		vi.mocked(fetchFileBytes).mockResolvedValue(PNG);
	});

	afterEach(async () => {
		await rmDir(dir, { recursive: true, force: true });
	});

	it('writes the bytes into the media directory and reports path and dimensions', async () => {
		const result = await run({ url: URL });

		expect(result.isError).toBeUndefined();
		const payload = result.structuredContent as Record<string, unknown>;
		expect(payload.mime).toBe('image/png');
		expect(payload.width).toBe(800);
		expect(payload.height).toBe(600);
		expect(payload.bytes).toBe(PNG.length);
		expect(String(payload.path).startsWith(dir)).toBe(true);
		expect(String(payload.filename)).toMatch(/^800px-Foo-[0-9a-f]{8}\.png$/);
		expect((await stat(String(payload.path))).size).toBe(PNG.length);
		expect(await readFile(String(payload.path))).toEqual(PNG);
		expect(text(result)).toContain('800×600 px');
		expect(text(result)).toContain(String(payload.path));
	});

	it('returns a preview image block for a small file', async () => {
		const result = await run({ url: URL });

		expect(result.content).toHaveLength(2);
		const image = result.content[1] as ImageContent;
		expect(image.type).toBe('image');
		expect(image.mimeType).toBe('image/png');
		expect(Buffer.from(image.data, 'base64')).toEqual(PNG);
	});

	it('omits the preview image block for a large file', async () => {
		vi.mocked(fetchFileBytes).mockResolvedValue(Buffer.concat([PNG, Buffer.alloc(600 * 1024)]));

		const result = await run({ url: URL });

		expect(result.content).toHaveLength(1);
	});

	it('honours an explicit filename', async () => {
		const result = await run({ url: URL, filename: 'logo.png' });

		const payload = result.structuredContent as Record<string, unknown>;
		expect(payload.filename).toBe('logo.png');
		expect(payload.path).toBe(join(dir, 'logo.png'));
	});

	it('refuses a file name that would escape the media directory', async () => {
		const result = await run({ url: URL, filename: '../escape.png' });

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('bare file name');
	});

	it('reports downloads as disabled when no media directory is configured', async () => {
		const result = await run({ url: URL }, ctxWith(new MediaDirsImpl([])));

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('MCP_MEDIA_DIRS');
	});

	it('refuses an SVG document instead of embedding an SVG in a figure', async () => {
		vi.mocked(fetchFileBytes).mockResolvedValue(
			Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
		);

		const result = await run({ url: URL });

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('embeddable raster');
		expect(text(result)).toContain('import and redraw');
	});

	it('refuses a private address as invalid input', async () => {
		vi.mocked(fetchFileBytes).mockRejectedValue(
			new SsrfValidationError('127.0.0.1 is a private address'),
		);

		const result = await run({ url: 'http://127.0.0.1/x.png' });

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('not reachable by this server');
	});

	it('names the size cap and the thumbnail workaround when the file is too large', async () => {
		vi.mocked(fetchFileBytes).mockRejectedValue(
			new FileTooLargeError(25_000_000, 20_000_000, 'MCP_MEDIA_MAX_BYTES'),
		);

		const result = await run({ url: URL });

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('thumbUrl');
	});

	it('reports an upstream HTTP error as upstream_failure', async () => {
		vi.mocked(fetchFileBytes).mockRejectedValue(
			new HttpStatusError(404, 'https://example/missing.png'),
		);

		const result = await run({ url: URL });

		expect(result.isError).toBe(true);
		expect(text(result)).toContain('upstream_failure');
	});
});
