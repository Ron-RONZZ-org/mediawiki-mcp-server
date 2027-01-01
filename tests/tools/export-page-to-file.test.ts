import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { hashText } from '../../src/services/contentSource.ts';
import { createMockMwn } from '../helpers/mock-mwn.ts';
import { contextOn, withWikiConfig } from '../helpers/fakeContext.ts';
import { exportPageToFile } from '../../src/tools/export-page-to-file.ts';
import { dispatch } from '../../src/runtime/dispatcher.ts';
import { SectionServiceImpl } from '../../src/services/sectionService.ts';
import { assertStructuredError, assertStructuredSuccess } from '../helpers/structuredResult.ts';

type MockMwn = ReturnType<typeof createMockMwn>;

interface WikiContent {
	page: object;
	sections?: object[];
	html?: string;
}

// Same mock shape get-page-content tests use: the page read, a section
// listing, and a render.
function wikiHolding({ page, sections = [], html }: WikiContent): MockMwn {
	return createMockMwn({
		request: vi.fn(async (params: { action?: string; prop?: string }) => {
			if (params.action === 'query') {
				return { query: { pages: [page] } };
			}
			return params.prop === 'sections'
				? { parse: { sections } }
				: { parse: { text: html, title: 'Test Page', pageid: 1 } };
		}),
	});
}

function pageRevision(content: string | undefined, overrides: Record<string, unknown> = {}) {
	return {
		pageid: 1,
		title: 'Test Page',
		revisions: [
			{
				revid: 42,
				timestamp: '2026-01-01T00:00:00Z',
				contentmodel: 'wikitext',
				size: 11,
				...(content === undefined ? {} : { content }),
				...overrides,
			},
		],
	};
}

let root: string;
let outputDir: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-export-root-'));
	outputDir = path.join(root, 'session-1');
	vi.stubEnv('MCP_CONTENT_ROOTS', root);
});

afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(root, { recursive: true, force: true });
});

const SECTIONS = [
	{ index: '1', level: '2', line: 'History', byteoffset: '9' },
	{ index: '2', level: '2', line: 'Geography', byteoffset: '9' },
];

describe('export-page-to-file', () => {
	it('exports the outline and wikitext source, returning paths and digests but not the body', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = withWikiConfig(contextOn(mock, { sections: new SectionServiceImpl() }), {
			siteLabel: 'LibreScience.org',
		});

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		const payload = result.structuredContent as {
			title: string;
			latestRevisionId: number;
			url: string;
			outputDir: string;
			files: Record<string, { path: string; bytes: number; sha256: string }>;
		};
		expect(payload.title).toBe('Test Page');
		expect(payload.latestRevisionId).toBe(42);
		expect(payload.outputDir).toBe(fs.realpathSync(root) + '/session-1');
		expect(Object.keys(payload.files).sort()).toEqual(['outline', 'source']);
		expect(payload.files.outline.path).toBe(
			path.join(fs.realpathSync(outputDir), 'Test-Page-42-LibreScience.org-OUTLINE.wiki'),
		);
		expect(payload.files.source.path).toBe(
			path.join(fs.realpathSync(outputDir), 'Test-Page-42-LibreScience.org-SOURCE.wiki'),
		);
		expect(payload.files.source.sha256).toBe(hashText('Hello world').sha256);
		expect(fs.readFileSync(payload.files.source.path, 'utf8')).toBe('Hello world');
		const outline = fs.readFileSync(payload.files.outline.path, 'utf8');
		expect(outline).toContain('1 (History)');
		expect(outline).toContain('2 (Geography)');
		// The body travels through the file, not the response.
		expect(text).not.toContain('Hello world');
	});

	it('defaults the site label to the wiki key when siteLabel is unset', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir },
			ctx,
		);

		const payload = result.structuredContent as {
			files: { outline: { path: string }; source: { path: string } };
		};
		expect(payload.files.source.path).toBe(
			path.join(fs.realpathSync(outputDir), 'Test-Page-42-test-wiki-SOURCE.wiki'),
		);
		expect(payload.files.outline.path).toBe(
			path.join(fs.realpathSync(outputDir), 'Test-Page-42-test-wiki-OUTLINE.wiki'),
		);
	});

	it('exports rendered HTML for content="html" without a source file', async () => {
		const mock = wikiHolding({
			page: pageRevision(undefined),
			sections: SECTIONS,
			html: '<p>Hello</p>',
		});
		const ctx = withWikiConfig(contextOn(mock, { sections: new SectionServiceImpl() }), {
			siteLabel: 'LibreScience.org',
		});

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'html', outputDir },
			ctx,
		);

		const payload = result.structuredContent as {
			files: Record<string, { path: string }>;
		};
		expect(Object.keys(payload.files).sort()).toEqual(['html', 'outline']);
		expect(payload.files.html.path).toBe(
			path.join(fs.realpathSync(outputDir), 'Test-Page-42-LibreScience.org-RENDERED-CONTENT.html'),
		);
		expect(fs.readFileSync(payload.files.html.path, 'utf8')).toBe('<p>Hello</p>');
	});

	it('exports all three files for content="both"', async () => {
		const mock = wikiHolding({
			page: pageRevision('Hello world'),
			sections: SECTIONS,
			html: '<p>Hello</p>',
		});
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'both', outputDir },
			ctx,
		);

		const payload = result.structuredContent as { files: Record<string, { path: string }> };
		expect(Object.keys(payload.files).sort()).toEqual(['html', 'outline', 'source']);
	});

	it('reports a missing page as not_found and writes nothing', async () => {
		const mock = wikiHolding({
			page: { pageid: 0, title: 'Missing Page', missing: true },
		});
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Missing Page', content: 'source', outputDir },
			ctx,
		);

		assertStructuredError(result, 'not_found');
		expect(fs.existsSync(outputDir)).toBe(false);
	});

	it('exports a page above the page-outline threshold whole, with no truncation marker', async () => {
		const mock = wikiHolding({
			page: pageRevision('x'.repeat(50000), { size: 50000 }),
			sections: SECTIONS,
		});
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		const payload = result.structuredContent as {
			files: { source: { path: string; bytes: number } };
		};
		expect(payload.files.source.bytes).toBe(50000);
		expect(text).not.toContain('Truncation:');
		expect(text).not.toContain('content-omitted');
		expect(fs.statSync(payload.files.source.path).size).toBe(50000);
	});

	it('refuses an over-cap export and writes nothing', async () => {
		const mock = wikiHolding({
			page: pageRevision('x'.repeat(2 * 1024 * 1024 + 1)),
			sections: SECTIONS,
		});
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir },
			ctx,
		);

		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('2097152');
		expect(fs.existsSync(outputDir)).toBe(false);
	});

	it('refuses to overwrite a differing file and writes none of the set', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = withWikiConfig(contextOn(mock, { sections: new SectionServiceImpl() }), {
			siteLabel: 'LibreScience.org',
		});
		fs.mkdirSync(outputDir, { recursive: true });
		const clash = path.join(
			fs.realpathSync(outputDir),
			'Test-Page-42-LibreScience.org-SOURCE.wiki',
		);
		fs.writeFileSync(clash, 'someone else wrote this');

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir },
			ctx,
		);

		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('different content');
		expect(
			fs.existsSync(
				path.join(fs.realpathSync(outputDir), 'Test-Page-42-LibreScience.org-OUTLINE.wiki'),
			),
		).toBe(false);
		expect(fs.readFileSync(clash, 'utf8')).toBe('someone else wrote this');
	});

	it('is idempotent: a repeated export of the same revision succeeds and keeps the files', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = withWikiConfig(contextOn(mock, { sections: new SectionServiceImpl() }), {
			siteLabel: 'LibreScience.org',
		});
		const args = { title: 'Test Page', content: 'source' as const, outputDir };

		const first = await exportPageToFile.handle(args, ctx);
		const second = await exportPageToFile.handle(args, ctx);

		const firstPayload = first.structuredContent as {
			files: Record<string, { path: string; sha256: string }>;
		};
		const secondPayload = second.structuredContent as {
			files: Record<string, { path: string; sha256: string }>;
		};
		expect(secondPayload.files).toEqual(firstPayload.files);
	});

	it('refuses an outputDir outside the content roots before reading the wiki', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir: '/tmp/definitely-not-in-a-content-root' },
			ctx,
		);

		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('outside the allowed content roots');
		expect(mock.request).not.toHaveBeenCalled();
	});

	it('refuses a relative outputDir', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const result = await exportPageToFile.handle(
			{ title: 'Test Page', content: 'source', outputDir: 'session-1' },
			ctx,
		);

		assertStructuredError(result, 'invalid_input');
	});

	it('is not gated as a wiki write: a read-only wiki still runs it through dispatch', async () => {
		const mock = wikiHolding({ page: pageRevision('Hello world'), sections: SECTIONS });
		const ctx = withWikiConfig(contextOn(mock, { sections: new SectionServiceImpl() }), {
			readOnly: true,
		});

		const result = await dispatch(
			exportPageToFile,
			ctx,
		)({ title: 'Test Page', content: 'source', outputDir });

		assertStructuredSuccess(result);
	});
});
