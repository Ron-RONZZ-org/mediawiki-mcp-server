import { describe, it, expect, vi } from 'vitest';
import { hashText } from '../../src/services/contentSource.ts';
import { createMockMwn } from '../helpers/mock-mwn.ts';
import { fakeContext, probeReporting, contextOn } from '../helpers/fakeContext.ts';
import { wikiAnswering } from '../helpers/wikiAnswering.ts';
import { getPageContent } from '../../src/tools/get-page-content.ts';
import { getPage } from '../../src/tools/get-page.ts';
import { dispatch } from '../../src/runtime/dispatcher.ts';
import { ContentFormat } from '../../src/results/contentFormat.ts';
import { SectionServiceImpl } from '../../src/services/sectionService.ts';
import {
	assertStructuredData,
	assertStructuredError,
	assertStructuredSuccess,
} from '../helpers/structuredResult.ts';

type MockMwn = ReturnType<typeof createMockMwn>;

interface WikiContent {
	page: object;
	sections?: object[];
	html?: string;
}

// A wiki holding `page`, answering the page read with it, a section listing
// with `sections`, and a render with `html`.
function wikiHolding({ page, sections = [], html }: WikiContent): MockMwn {
	return createMockMwn({
		request: vi.fn(async (params: { action?: string; prop?: string }) => {
			if (params.action === 'query') {
				return { query: { pages: [page] } };
			}
			return params.prop === 'sections' ? { parse: { sections } } : { parse: { text: html } };
		}),
	});
}

// The page reads the wiki received, in order.
function pageReads(mock: MockMwn): Record<string, unknown>[] {
	return mock.request.mock.calls
		.map(([params]) => params as Record<string, unknown>)
		.filter((params) => params.action === 'query');
}

describe('get-page-content', () => {
	it('returns page source', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: 'Hello world',
					},
				],
			},
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.source,
				metadata: false,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Source: Hello world');
		expect(text).not.toContain('Page ID:');
		expect(text).not.toContain('Title:');
		expect(pageReads(mock)).toEqual([expect.objectContaining({ titles: 'Test Page' })]);
	});

	it('returns HTML using action=parse', async () => {
		const mock = createMockMwn({
			request: vi.fn(async (params: { action?: string }) => {
				if (params.action === 'query') {
					return {
						query: {
							pages: [
								{
									pageid: 1,
									title: 'Test Page',
									revisions: [{ revid: 42, size: 100, contentmodel: 'wikitext' }],
								},
							],
						},
					};
				}
				return { parse: { text: '<p>Hello</p>' } };
			}),
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.html,
				metadata: false,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('HTML: <p>Hello</p>');
	});

	it('returns metadata without content for ContentFormat.none', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
					},
				],
			},
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.none,
				metadata: true,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Page ID: 1');
		expect(text).toContain('Title: Test Page');
		expect(text).toContain('Latest revision ID: 42');
		expect(text).toContain('Content model: wikitext');
		expect(text).not.toContain('Source:');
		expect(text).not.toContain('HTML:');
	});

	it('returns error when page is missing', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 0,
				title: 'Missing Page',
				missing: true,
			},
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Missing Page',
				content: ContentFormat.source,
				metadata: false,
			},
			ctx,
		);

		const envelope = assertStructuredError(result, 'not_found');
		expect(envelope.message).toContain('not found');
	});

	it('returns both metadata and source when both requested', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: 'Hello world',
					},
				],
			},
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.source,
				metadata: true,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Page ID: 1');
		expect(text).toContain('Source: Hello world');
	});

	it('returns error on mwn failure via dispatcher', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockRejectedValue(new Error('API error')),
		});
		const ctx = contextOn(mock);

		const result = await dispatch(
			getPageContent,
			ctx,
		)({
			title: 'Test Page',
			content: ContentFormat.source,
			metadata: false,
		});

		const envelope = assertStructuredError(result, 'upstream_failure');
		expect(envelope.message).toContain('API error');
	});

	it("fails with the wiki's refusal when the read is refused", async () => {
		const wiki = wikiAnswering({
			error: { code: 'readapidenied', info: 'You need read permission to use this module.' },
		});

		const result = await dispatch(
			getPageContent,
			contextOn(wiki.mwn),
		)({ title: 'Test Page', content: ContentFormat.source, metadata: false });

		assertStructuredError(result, 'permission_denied', 'readapidenied');
	});

	it('forwards section as rvsection for source content', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: 'Section body',
					},
				],
			},
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.source,
				metadata: false,
				section: 2,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Source: Section body');
		expect(pageReads(mock)).toEqual([expect.objectContaining({ rvsection: 2 })]);
	});

	it('forwards section as parse section for html content', async () => {
		const request = vi.fn(async (params: { action?: string }) => {
			if (params.action === 'query') {
				return {
					query: {
						pages: [
							{
								pageid: 1,
								title: 'Test Page',
								revisions: [{ revid: 42, size: 100, contentmodel: 'wikitext' }],
							},
						],
					},
				};
			}
			return { parse: { text: '<p>Section HTML</p>' } };
		});
		const mock = createMockMwn({ request });
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.html,
				metadata: false,
				section: 1,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('HTML: <p>Section HTML</p>');
		expect(request).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'parse',
				page: 'Test Page',
				section: 1,
			}),
		);
	});

	it('rejects section with content="none"', async () => {
		const ctx = fakeContext();

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.none,
				metadata: true,
				section: 2,
			},
			ctx,
		);

		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('section is not compatible with content="none"');
	});

	it('reports the full-page size in metadata even when section is set', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						size: 98765,
						content: 'Section body',
					},
				],
			},
			sections: [{ line: 'History' }],
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.source,
				metadata: true,
				section: 1,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Size: 98765');
		expect(pageReads(mock)).toEqual([expect.objectContaining({ rvsection: 1 })]);
	});

	it('omits size from metadata when the revision has no size field', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'No Size',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
					},
				],
			},
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'No Size',
				content: ContentFormat.none,
				metadata: true,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).not.toContain('Size:');
	});

	it('metadata=true includes size and sections array (lead slot is empty string)', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						size: 12345,
					},
				],
			},
			sections: [
				{ line: 'History', number: '1', index: '1' },
				{ line: 'Background', number: '2', index: '2' },
			],
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.none,
				metadata: true,
			},
			ctx,
		);

		assertStructuredSuccess(result);
		const data = assertStructuredData(result);
		expect(data.size).toBe(12345);
		expect(data.sections).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'History', level: 0, editable: true, bytes: null },
			{ section: '2', heading: 'Background', level: 0, editable: true, bytes: null },
		]);
	});

	it('attaches content-truncated truncation when source exceeds the byte cap', async () => {
		const big = 'x'.repeat(75001);
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Big',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: big,
					},
				],
			},
			sections: [{ line: 'History', index: '1', level: '2' }],
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Big',
				content: ContentFormat.source,
				metadata: false,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		// Source body is ~75000 chars, rendered as long-string block after Source: label.
		expect(text).toMatch(/Source:\n\nx{75000}/);
		expect(text).toContain('Truncation:');
		expect(text).toContain('  Reason: content-truncated');
		expect(text).toContain('  Returned bytes: 75000');
		expect(text).toContain('  Total bytes: 75001');
		expect(text).toContain('  Item noun: wikitext');
		expect(text).toContain('  Tool name: get-page-content');
		expect(assertStructuredData(result).truncation.sections).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: null },
		]);
	});

	it('omits truncation when source is exactly at the byte cap', async () => {
		const exact = 'y'.repeat(75000);
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Exact',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: exact,
					},
				],
			},
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{
				title: 'Exact',
				content: ContentFormat.source,
				metadata: false,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toMatch(/Source:\n\ny{75000}/);
		expect(text).not.toContain('Truncation:');
	});

	it('attaches content-truncated truncation when HTML exceeds the byte cap', async () => {
		const bigHtml = '<p>' + 'x'.repeat(85000) + '</p>';
		const request = vi.fn(async (params: { action?: string; prop?: string }) => {
			if (params.action === 'query') {
				return {
					query: {
						pages: [
							{
								pageid: 1,
								title: 'Huge',
								revisions: [{ revid: 42, size: 90000, contentmodel: 'wikitext' }],
							},
						],
					},
				};
			}
			if (params.prop === 'sections') {
				return { parse: { sections: [{ line: 'Heading', index: '1', level: '2' }] } };
			}
			return { parse: { text: bigHtml } };
		});
		const mock = createMockMwn({ request });
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Huge',
				content: ContentFormat.html,
				metadata: false,
				full: true,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		// Truncated HTML is rendered as long-string block.
		expect(text).toMatch(/HTML:\n\n<p>x+/);
		expect(text).toContain('Truncation:');
		expect(text).toContain('  Reason: content-truncated');
		expect(text).toContain('  Returned bytes: 75000');
		expect(text).toContain('  Item noun: HTML');
		expect(text).toContain('  Tool name: get-page-content');
		expect(assertStructuredData(result).truncation.sections).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'Heading', level: 2, editable: true, bytes: null },
		]);
	});

	// A caller that already passed section=N cannot narrow by passing it again,
	// so the marker names that section's own subsections instead of the outline
	// of a page it did not ask for.
	it("lists the requested section's subsections when a section read is truncated", async () => {
		const list = vi.fn().mockResolvedValue([
			{ index: '1', level: 2, line: 'History', editable: true },
			{ index: '2', level: 3, line: 'Origins', editable: true },
			{ index: '3', level: 3, line: 'Modern era', editable: true },
			{ index: '4', level: 2, line: 'Geography', editable: true },
		]);
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Big',
				revisions: [{ revid: 42, contentmodel: 'wikitext', content: 'x'.repeat(75001) }],
			},
		});
		const ctx = contextOn(mock, {
			sections: { list, listInSource: vi.fn() },
		});

		const result = await getPageContent.handle(
			{ title: 'Big', content: ContentFormat.source, metadata: false, section: 1 },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(assertStructuredData(result).truncation.sections).toEqual([
			{ section: '2', heading: 'Origins', level: 3, editable: true, bytes: null },
			{ section: '3', heading: 'Modern era', level: 3, editable: true, bytes: null },
		]);
		expect(text).not.toContain('Geography');
		expect(text).toContain('subsection numbers');
	});

	it('reports that no narrower read exists when the truncated section has no subsections', async () => {
		const list = vi.fn().mockResolvedValue([
			{ index: '1', level: 2, line: 'History', editable: true },
			{ index: '2', level: 2, line: 'Geography', editable: true },
		]);
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Big',
				revisions: [{ revid: 42, contentmodel: 'wikitext', content: 'x'.repeat(75001) }],
			},
		});
		const ctx = contextOn(mock, {
			sections: { list, listInSource: vi.fn() },
		});

		const result = await getPageContent.handle(
			{ title: 'Big', content: ContentFormat.source, metadata: false, section: 1 },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('No narrower read returns more of this section');
		expect(text).toContain("operation='find-replace'");
		// Naming the sections of a page the caller did not ask for is what sent it
		// back to the call it had just made.
		expect(text).not.toContain('Sections:');
		expect(text).not.toContain('Geography');
	});

	// The lead has no heading of its own, so childrenOf finds no entry for it.
	it('reports that no narrower read exists when a truncated lead read has no subsections', async () => {
		const list = vi
			.fn()
			.mockResolvedValue([{ index: '1', level: 2, line: 'History', editable: true }]);
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Big',
				revisions: [{ revid: 42, contentmodel: 'wikitext', content: 'x'.repeat(75001) }],
			},
		});
		const ctx = contextOn(mock, {
			sections: { list, listInSource: vi.fn() },
		});

		const result = await getPageContent.handle(
			{ title: 'Big', content: ContentFormat.source, metadata: false, section: 0 },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('No narrower read returns more of this section');
	});

	// A write scoped to a section needs the revision its number was read from, so
	// the read that produced the number has to carry it.
	it('reports the revision ID on a source read without metadata', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [{ revid: 42, contentmodel: 'wikitext', content: '== One ==\nbody' }],
			},
		});
		const ctx = contextOn(mock);

		const result = await getPageContent.handle(
			{ title: 'Test Page', content: ContentFormat.source, metadata: false, section: 1 },
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(text).toContain('Latest revision ID: 42');
	});

	it('builds the page URL from the public siteinfo server, not the configured server', async () => {
		const mock = createMockMwn({
			request: vi.fn(async (params: { action?: string }) => {
				if (params.action === 'query') {
					return {
						query: {
							pages: [
								{
									pageid: 1,
									title: 'Test Page',
									revisions: [{ revid: 42, size: 100, contentmodel: 'wikitext' }],
								},
							],
						},
					};
				}
				return { parse: { text: '<p>Hello</p>', title: 'Test Page', pageid: 1 } };
			}),
		});
		const ctx = contextOn(mock, {
			wikiProbe: probeReporting({ server: 'https://public.example', articlepath: '/wiki' }),
		});

		const result = await getPageContent.handle(
			{ title: 'Test Page', content: ContentFormat.html, metadata: false },
			ctx,
		);
		const text = assertStructuredSuccess(result);
		expect(text).toContain('https://public.example/wiki/Test_Page');
	});

	it('html+metadata calls read once and returns both metadata and html', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
					},
				],
			},
			html: '<p>Hello</p>',
		});
		const ctx = contextOn(mock, {
			sections: new SectionServiceImpl(),
		});

		const result = await getPageContent.handle(
			{
				title: 'Test Page',
				content: ContentFormat.html,
				metadata: true,
			},
			ctx,
		);

		const text = assertStructuredSuccess(result);
		expect(pageReads(mock)).toHaveLength(1);
		expect(text).toContain('Page ID: 1');
		expect(text).toContain('HTML: <p>Hello</p>');
	});
});

describe('get-page-content outline-first', () => {
	function bigPage(size: number) {
		return wikiHolding({
			page: {
				pageid: 1,
				title: 'Big',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						size,
						content: 'x'.repeat(10),
					},
				],
			},
			sections: [
				{ index: '1', level: '2', line: 'History', byteoffset: '100' },
				{ index: '2', level: '2', line: 'Geography', byteoffset: '20000' },
			],
		});
	}

	it('returns the outline instead of the body for an oversized whole-page read', async () => {
		const ctx = contextOn(bigPage(50000), { sections: new SectionServiceImpl() });
		const result = await getPageContent.handle(
			{ title: 'Big', content: ContentFormat.source, metadata: false },
			ctx,
		);
		const text = assertStructuredSuccess(result);
		expect(text).not.toContain('Source:');
		expect(text).toContain('Reason: content-omitted');
		expect(assertStructuredData(result).truncation.sections[1]).toMatchObject({
			section: '1',
			heading: 'History',
			level: 2,
			editable: true,
		});
		expect(text).toContain('Remedy hint:');
	});

	it('full=true returns the body', async () => {
		const ctx = contextOn(bigPage(50000), { sections: new SectionServiceImpl() });
		const text = assertStructuredSuccess(
			await getPageContent.handle(
				{ title: 'Big', content: ContentFormat.source, metadata: false, full: true },
				ctx,
			),
		);
		expect(text).toContain('Source: xxxxxxxxxx');
		expect(text).not.toContain('content-omitted');
	});

	it('content=outline always returns only the outline', async () => {
		const ctx = contextOn(bigPage(50000), { sections: new SectionServiceImpl() });
		const text = assertStructuredSuccess(
			await getPageContent.handle(
				{ title: 'Big', content: ContentFormat.outline, metadata: false },
				ctx,
			),
		);
		expect(text).toContain('Sections:');
		expect(text).not.toContain('Source:');
		expect(text).not.toContain('content-omitted');
	});

	it('accepts a heading name for section', async () => {
		const mock = bigPage(50000);
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });
		await getPageContent.handle(
			{ title: 'Big', content: ContentFormat.source, metadata: false, section: 'history' },
			ctx,
		);
		expect(pageReads(mock)).toContainEqual(expect.objectContaining({ rvsection: 1 }));
	});

	it('echoes contentSha256 and contentBytes of the returned wikitext', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: 'Hello world',
					},
				],
			},
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await getPageContent.handle(
			{ title: 'Test Page', content: ContentFormat.source, metadata: false, full: true },
			ctx,
		);

		const payload = result.structuredContent as { contentSha256?: string; contentBytes?: number };
		expect(payload.contentSha256).toBe(hashText('Hello world').sha256);
		expect(payload.contentBytes).toBe(11);
	});
});

describe('get-page compatibility alias', () => {
	it('stays registered under the upstream name and delegates to get-page-content', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						content: 'Hello world',
					},
				],
			},
		});
		const ctx = contextOn(mock);

		expect(getPage.name).toBe('get-page');
		expect(getPage.description).toContain('get-page-content');
		const result = await getPage.handle(
			{ title: 'Test Page', content: ContentFormat.source, metadata: false },
			ctx,
		);
		const text = assertStructuredSuccess(result);
		expect(text).toContain('Source: Hello world');
	});
});

describe('get-page-content humanForm', () => {
	it('returns structured sections by default and legacy outline lines under humanForm=true', async () => {
		const mock = wikiHolding({
			page: {
				pageid: 1,
				title: 'Test Page',
				revisions: [
					{
						revid: 42,
						timestamp: '2026-01-01T00:00:00Z',
						contentmodel: 'wikitext',
						size: 12345,
					},
				],
			},
			sections: [{ line: 'History', index: '1', level: '2' }],
		});
		const ctx = contextOn(mock, { sections: new SectionServiceImpl() });

		const structured = await dispatch(
			getPageContent,
			ctx,
		)({
			title: 'Test Page',
			content: ContentFormat.none,
			metadata: true,
		});
		expect(assertStructuredData(structured).sections).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: null },
		]);

		const legacy = await dispatch(
			getPageContent,
			ctx,
		)({
			title: 'Test Page',
			content: ContentFormat.none,
			metadata: true,
			humanForm: true,
		});
		const text = assertStructuredSuccess(legacy);
		expect(text).toContain('Sections:\n- 0 (Lead)\n- 1 (History)');
	});
});
