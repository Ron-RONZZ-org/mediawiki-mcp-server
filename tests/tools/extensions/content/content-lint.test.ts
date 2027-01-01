import { describe, it, expect, vi } from 'vitest';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData, assertStructuredError } from '../../../helpers/structuredResult.ts';
import { contentLint } from '../../../../src/tools/extensions/content/content-lint.ts';

describe('content-lint', () => {
	it('lints a page and returns the API payload', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({
				wbcontentlint: {
					title: 'Template:Demo',
					revid: 12,
					clean: false,
					optedOut: false,
					rulesSkipped: [],
					problems: [
						{
							rule: 'theme-literal',
							severity: 'warning',
							line: 1,
							column: 20,
							excerpt: '<div style="background:#f8f9fa">x</div>',
							message: 'Colour literal "#f8f9fa" …',
							hint: 'Use a Common.css class …',
						},
					],
				},
			}),
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await contentLint.handle(toolArgs(contentLint, { page: 'Template:Demo' }), ctx);

		expect(mock.request.mock.calls[0][0]).toMatchObject({
			action: 'wbcontentlint',
			page: 'Template:Demo',
		});
		expect(assertStructuredData(result)).toMatchObject({
			title: 'Template:Demo',
			clean: false,
			optedOut: false,
		});
	});

	it('passes a wikitext draft and raw through', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({ wbcontentlint: { clean: true } }),
		});
		const ctx = fakeContext({ mwn: async () => mock as never });

		await contentLint.handle(
			toolArgs(contentLint, { text: '<div style="color:red">x</div>', raw: true }),
			ctx,
		);

		expect(mock.request.mock.calls[0][0]).toMatchObject({
			action: 'wbcontentlint',
			text: '<div style="color:red">x</div>',
			raw: 1,
		});
	});

	it('rejects zero or multiple targets as invalid_input', async () => {
		const mock = createMockMwn({ request: vi.fn() });
		const ctx = fakeContext({ mwn: async () => mock as never });

		const none = await contentLint.handle(toolArgs(contentLint, {}), ctx);
		assertStructuredError(none, 'invalid_input');
		const both = await contentLint.handle(toolArgs(contentLint, { page: 'A', text: 'B' }), ctx);
		assertStructuredError(both, 'invalid_input');
		expect(mock.request).not.toHaveBeenCalled();
	});

	it('reports a missing wbcontentlint payload as upstream_failure', async () => {
		const mock = createMockMwn({ request: vi.fn().mockResolvedValue({ success: 1 }) });
		const ctx = fakeContext({ mwn: async () => mock as never });

		const result = await contentLint.handle(toolArgs(contentLint, { page: 'Some page' }), ctx);
		assertStructuredError(result, 'upstream_failure');
	});

	it('is annotated as read-only', () => {
		expect(contentLint.annotations.readOnlyHint).toBe(true);
	});
});
