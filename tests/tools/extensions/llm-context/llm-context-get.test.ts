import { describe, it, expect, vi } from 'vitest';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData, assertStructuredError } from '../../../helpers/structuredResult.ts';
import { llmContextGet } from '../../../../src/tools/extensions/llm-context/llm-context-get.ts';

describe('llm-context-get', () => {
	it('returns the LLM context text of a page', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({
				llmcontext: {
					kind: 'page',
					title: 'Help:Contributing',
					text: 'Expanded text.',
					contentType: 'text/x-wiki',
					url: 'https://wiki.test/wiki/Help:Contributing?action=raw&templates=expand',
				},
			}),
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await llmContextGet.handle(
			toolArgs(llmContextGet, { title: 'Help:Contributing' }),
			ctx,
		);

		expect(mock.request.mock.calls[0][0]).toMatchObject({
			action: 'llmcontext',
			title: 'Help:Contributing',
			format: 'json',
		});
		expect(assertStructuredData(result)).toMatchObject({
			kind: 'page',
			title: 'Help:Contributing',
			text: 'Expanded text.',
			contentType: 'text/x-wiki',
			truncated: false,
		});
	});

	it('passes Source item ranges and media through, uppercasing the item id', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({
				llmcontext: {
					kind: 'source',
					title: 'Q42',
					text: 'Source text.',
					contentType: 'text/plain',
					url: 'https://wiki.test/wiki/Special:SourceText/raw/item/Q42',
					citation: 'Author (2020).',
					pageCount: 12,
					sectionCount: 4,
					media: [{ id: 'm1' }],
				},
			}),
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await llmContextGet.handle(
			toolArgs(llmContextGet, {
				itemId: 'q42',
				pageFrom: 2,
				pageTo: 3,
				media: true,
			}),
			ctx,
		);

		expect(mock.request.mock.calls[0][0]).toMatchObject({
			action: 'llmcontext',
			item: 'Q42',
			pagefrom: '2',
			pageto: '3',
			media: '1',
		});
		expect(assertStructuredData(result)).toMatchObject({
			kind: 'source',
			citation: 'Author (2020).',
			pageCount: 12,
			sectionCount: 4,
			media: [{ id: 'm1' }],
		});
	});

	it('requires exactly one of title or itemId', async () => {
		const mock = createMockMwn({ request: vi.fn() });
		const ctx = fakeContext({ mwn: async () => mock as never });

		const neither = await llmContextGet.handle(toolArgs(llmContextGet, {}), ctx);
		expect(assertStructuredError(neither, 'invalid_input').message).toContain(
			'exactly one of title or itemId',
		);
		const both = await llmContextGet.handle(
			toolArgs(llmContextGet, { title: 'X', itemId: 'Q1' }),
			ctx,
		);
		expect(assertStructuredError(both, 'invalid_input').message).toContain(
			'exactly one of title or itemId',
		);
	});

	it('truncates at maxBytes and reports the byte counts', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({
				llmcontext: {
					kind: 'page',
					title: 'X',
					text: '0123456789abcdef',
					contentType: 'text/x-wiki',
					url: 'https://wiki.test/wiki/X?action=raw&templates=expand',
				},
			}),
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await llmContextGet.handle(
			toolArgs(llmContextGet, { title: 'X', maxBytes: 5 }),
			ctx,
		);
		expect(assertStructuredData(result)).toMatchObject({
			text: '01234',
			truncated: true,
			totalBytes: 16,
		});
	});

	it('errors upstream_failure when the API returns no payload', async () => {
		const mock = createMockMwn({ request: vi.fn().mockResolvedValue({}) });
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await llmContextGet.handle(toolArgs(llmContextGet, { title: 'X' }), ctx);
		expect(assertStructuredError(result, 'upstream_failure').message).toContain(
			'returned no content',
		);
	});
});
