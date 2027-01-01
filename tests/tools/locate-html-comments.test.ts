import { describe, it, expect, vi } from 'vitest';
import type { Mock } from 'vitest';
import { createMockMwn, type MockMwn } from '../helpers/mock-mwn.ts';
import { contextOn } from '../helpers/fakeContext.ts';
import { locateHtmlComments } from '../../src/tools/locate-html-comments.ts';
import { dispatch } from '../../src/runtime/dispatcher.ts';
import { SectionServiceImpl } from '../../src/services/sectionService.ts';
import {
	assertStructuredData,
	assertStructuredError,
	assertStructuredSuccess,
} from '../helpers/structuredResult.ts';

const SOURCE = [
	'Lead text <!-- lead advice -->',
	'',
	'== History ==',
	'Body <!-- fix: cite a source -->',
	'<!-- add an image -->',
	'',
	'=== Origins ===',
	'Sentence <!-- clarify wording --> tail',
	'',
	'== Notes ==',
	'Done.',
].join('\n');

const SECTIONS = [
	{
		index: '1',
		level: '2',
		line: 'History',
		byteoffset: String(SOURCE.indexOf('== History')),
	},
	{
		index: '2',
		level: '3',
		line: 'Origins',
		byteoffset: String(SOURCE.indexOf('=== Origins')),
	},
	{
		index: '3',
		level: '2',
		line: 'Notes',
		byteoffset: String(SOURCE.indexOf('== Notes')),
	},
];

function mockFor(
	options: {
		source?: string;
		sections?: unknown[];
		title?: string;
		pages?: unknown[];
	} = {},
): { mock: MockMwn; ctx: ReturnType<typeof contextOn> } {
	const source = options.source ?? SOURCE;
	const title = options.title ?? 'Foo';
	const massQuery = vi.fn().mockResolvedValue([
		{
			query: {
				pages: options.pages ?? [
					{
						pageid: 1,
						title,
						revisions: [
							{
								revid: 42,
								timestamp: '2026-01-01T00:00:00Z',
								slots: {
									main: {
										contentmodel: 'wikitext',
										size: Buffer.byteLength(source, 'utf8'),
										content: source,
									},
								},
							},
						],
					},
				],
			},
		},
	]);
	const request = vi.fn(async (params: { action?: string; prop?: string }) => {
		if (params.action === 'parse' && params.prop === 'sections') {
			return { parse: { sections: options.sections ?? SECTIONS } };
		}
		throw new Error(`unexpected request ${JSON.stringify(params)}`);
	});
	const mock = createMockMwn({ massQuery, request });
	const ctx = contextOn(mock, { sections: new SectionServiceImpl() });
	return { mock, ctx };
}

describe('locate-html-comments', () => {
	describe('validation', () => {
		it('rejects an empty titles array', async () => {
			const { ctx } = mockFor();
			const result = await locateHtmlComments.handle({ titles: [] }, ctx);
			const envelope = assertStructuredError(result, 'invalid_input');
			expect(envelope.message).toContain('titles');
		});

		it('rejects more than 50 titles', async () => {
			const { ctx } = mockFor();
			const titles = Array.from({ length: 51 }, (_, i) => `T${i}`);
			const result = await locateHtmlComments.handle({ titles }, ctx);
			assertStructuredError(result, 'invalid_input');
		});

		it('rejects revisionId with more than one title', async () => {
			const { ctx } = mockFor();
			const result = await locateHtmlComments.handle(
				{ titles: ['Foo', 'Bar'], revisionId: 100 },
				ctx,
			);
			const envelope = assertStructuredError(result, 'invalid_input');
			expect(envelope.message).toContain('revisionId');
		});
	});

	it('returns metadata, per-section comment counts and the located comments', async () => {
		const { ctx } = mockFor();
		const result = await locateHtmlComments.handle({ titles: ['Foo'] }, ctx);

		const data = assertStructuredData(result);
		expect(data.pages).toHaveLength(1);
		const page = data.pages[0];
		expect(page).toMatchObject({
			title: 'Foo',
			pageId: 1,
			revisionId: 42,
			latestRevisionId: 42,
			revisionTimestamp: '2026-01-01T00:00:00Z',
			contentModel: 'wikitext',
			url: 'https://test.wiki/wiki/Foo',
			commentCount: 4,
		});
		expect(page.size).toBe(Buffer.byteLength(SOURCE, 'utf8'));
		expect(page.comments).toEqual([
			{
				id: 1,
				section: '0',
				heading: null,
				editable: true,
				text: 'lead advice',
				line: 1,
			},
			{
				id: 2,
				section: '1',
				heading: 'History',
				editable: true,
				text: 'fix: cite a source',
				line: 4,
			},
			{
				id: 3,
				section: '1',
				heading: 'History',
				editable: true,
				text: 'add an image',
				line: 5,
			},
			{
				id: 4,
				section: '2',
				heading: 'Origins',
				editable: true,
				text: 'clarify wording',
				line: 8,
			},
		]);
		// Only the sections that carry comments are listed; Notes (section 3) is absent.
		expect(page.outline.map((ref: { section: string }) => ref.section)).toEqual(['0', '1', '2']);
		expect(page.outline.map((ref: { comments: number }) => ref.comments)).toEqual([1, 2, 1]);
		expect(page.outline[0]).toMatchObject({
			section: '0',
			heading: null,
			level: 0,
			editable: true,
		});
		expect(page.outline[1]).toMatchObject({
			section: '1',
			heading: 'History',
			level: 2,
			editable: true,
		});
		expect(page.outline.every((ref: { bytes: number | null }) => ref.bytes !== null)).toBe(true);
	});

	it('reports missing titles inline instead of erroring', async () => {
		const { ctx } = mockFor({
			pages: [{ title: 'Foo', missing: true }],
		});
		const result = await locateHtmlComments.handle({ titles: ['Foo'] }, ctx);
		const data = assertStructuredData(result);
		expect(data.pages).toEqual([]);
		expect(data.missing).toEqual(['Foo']);
	});

	it('narrows to a section by heading name or number', async () => {
		const { ctx } = mockFor();
		const byName = await locateHtmlComments.handle({ titles: ['Foo'], section: 'History' }, ctx);
		const named = assertStructuredData(byName).pages[0];
		expect(named.comments.map((c: { text: string }) => c.text)).toEqual([
			'fix: cite a source',
			'add an image',
		]);
		expect(named.commentCount).toBe(2);
		expect(named.outline.map((ref: { section: string }) => ref.section)).toEqual(['1']);

		const byNumber = await locateHtmlComments.handle({ titles: ['Foo'], section: 0 }, ctx);
		const lead = assertStructuredData(byNumber).pages[0];
		expect(lead.comments).toHaveLength(1);
		expect(lead.comments[0].text).toBe('lead advice');
	});

	it('returns validation error for a section name the page does not have', async () => {
		const { ctx } = mockFor();
		const result = await locateHtmlComments.handle(
			{ titles: ['Foo'], section: 'Nonexistent' },
			ctx,
		);
		assertStructuredError(result, 'invalid_input');
	});

	it('flags approximate section attribution when the parsed section list differs', async () => {
		const { ctx } = mockFor({ sections: [] });
		const result = await locateHtmlComments.handle({ titles: ['Foo'] }, ctx);
		const page = assertStructuredData(result).pages[0];
		expect(page.sectionAttribution).toBe('approximate');
		expect(page.warnings[0]).toContain('Section numbers come from the page source headings');
		expect(page.comments.map((c: { section: string }) => c.section)).toEqual(['0', '1', '1', '2']);
	});

	it('truncates comments beyond the byte budget and marks the page', async () => {
		const { ctx } = mockFor();
		const result = await locateHtmlComments.handle({ titles: ['Foo'], maxBytes: 260 }, ctx);
		const page = assertStructuredData(result).pages[0];
		expect(page.comments.length).toBeGreaterThan(0);
		expect(page.comments.length).toBeLessThan(4);
		expect(page.commentCount).toBe(4);
		expect(page.truncation).toMatchObject({
			reason: 'content-truncated',
			itemNoun: 'comments',
			toolName: 'locate-html-comments',
		});
	});

	it('names pages it cannot return within the budget for a follow-up call', async () => {
		const { ctx } = mockFor();
		const result = await locateHtmlComments.handle({ titles: ['Foo'], maxBytes: 5 }, ctx);
		const data = assertStructuredData(result);
		expect(data.pages).toEqual([]);
		expect(data.truncation).toMatchObject({
			reason: 'more-available',
			itemNoun: 'pages',
			continueWith: { param: 'titles', value: 'Foo' },
		});
	});

	it('renders legacy outline lines when humanForm is true and structured objects by default', async () => {
		const { ctx } = mockFor();
		const structured = await dispatch(locateHtmlComments, ctx)({ titles: ['Foo'] });
		const structuredPage = assertStructuredData(structured).pages[0];
		expect(typeof structuredPage.outline[0]).toBe('object');
		expect(structuredPage.outline[0]).toMatchObject({
			section: '0',
			heading: null,
			comments: 1,
		});

		const human = await dispatch(
			locateHtmlComments,
			ctx,
		)({
			titles: ['Foo'],
			humanForm: true,
		});
		const humanText = assertStructuredSuccess(human);
		const humanPage = assertStructuredData(human).pages[0];
		expect(humanPage.outline).toEqual([
			expect.stringMatching(/^0 \(Lead\) — .* — 1 comment$/),
			expect.stringMatching(/^1 \(History\) — .* — 2 comments$/),
			expect.stringMatching(/^2 \(Origins\) — .* — 1 comment$/),
		]);
		expect(humanText).toContain('Outline:');
		expect(humanText).toContain('0 (Lead) — ');
	});

	describe('revisionId', () => {
		function mockRevision(options: { title?: string; missing?: boolean } = {}) {
			let title = options.title ?? 'Foo';
			const request: Mock = vi.fn(async (params: Record<string, unknown>) => {
				if (params.action === 'parse' && params.prop === 'sections') {
					return { parse: { sections: SECTIONS } };
				}
				if (params.revids !== undefined) {
					return {
						query: {
							pages: options.missing
								? [{ title, missing: true }]
								: [
										{
											pageid: 1,
											title,
											revisions: [
												{
													revid: 100,
													timestamp: '2025-01-01T00:00:00Z',
													slots: {
														main: {
															contentmodel: 'wikitext',
															size: Buffer.byteLength(SOURCE, 'utf8'),
															content: SOURCE,
														},
													},
												},
											],
										},
									],
						},
					};
				}
				if (params.titles === title && params.prop === 'revisions') {
					return { query: { pages: [{ title, revisions: [{ revid: 200 }] }] } };
				}
				throw new Error(`unexpected request ${JSON.stringify(params)}`);
			});
			const mock = createMockMwn({ request });
			return { mock, ctx: contextOn(mock, { sections: new SectionServiceImpl() }) };
		}

		it('inspects the requested revision and reports the current latest alongside', async () => {
			const { mock, ctx } = mockRevision();
			const result = await locateHtmlComments.handle({ titles: ['Foo'], revisionId: 100 }, ctx);
			const page = assertStructuredData(result).pages[0];
			expect(page.revisionId).toBe(100);
			expect(page.latestRevisionId).toBe(200);
			expect(page.revisionTimestamp).toBe('2025-01-01T00:00:00Z');
			expect(mock.request).toHaveBeenCalledWith(
				expect.objectContaining({ action: 'parse', oldid: '100', prop: 'sections' }),
			);
		});

		it('errors when the revision belongs to another page', async () => {
			const { ctx } = mockRevision({ title: 'Other' });
			const result = await locateHtmlComments.handle({ titles: ['Foo'], revisionId: 100 }, ctx);
			const envelope = assertStructuredError(result, 'invalid_input');
			expect(envelope.message).toContain('belongs to page "Other"');
		});

		it('reports not_found when the revision does not exist', async () => {
			const { ctx } = mockRevision({ missing: true });
			const result = await locateHtmlComments.handle({ titles: ['Foo'], revisionId: 100 }, ctx);
			assertStructuredError(result, 'not_found');
		});
	});
});
