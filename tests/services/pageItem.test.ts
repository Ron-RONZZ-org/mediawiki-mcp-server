import { describe, it, expect, vi } from 'vitest';
import type { Mwn } from 'mwn';
import { createMockMwn } from '../helpers/mock-mwn.ts';
import { contextOn } from '../helpers/fakeContext.ts';
import { sitelinkedItemForPage } from '../../src/services/pageItem.ts';

function contextWithExtensions(mwn: Mwn, extensions: string[]) {
	return contextOn(mwn, {
		wikiProbe: {
			inspect: async () => ({ reachable: true, extensions: new Set(extensions) }),
			invalidate: () => {},
		},
	});
}

describe('sitelinkedItemForPage', () => {
	it('returns the Q-id of the item sitelinked to the page', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({ entities: { Q4605: { id: 'Q4605' } } }),
		});
		const mwn = mock as unknown as Mwn;

		const item = await sitelinkedItemForPage(
			contextWithExtensions(mwn, ['WikibaseRepository']),
			mwn,
			'GeoGebra:TaylorExpansion',
		);

		expect(item).toBe('Q4605');
		expect(mock.request).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'wbgetentities',
				sites: 'wikibase',
				titles: 'GeoGebra:TaylorExpansion',
			}),
		);
	});

	it('returns null when the page has no item', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue({ entities: {} }),
		});
		const mwn = mock as unknown as Mwn;

		const item = await sitelinkedItemForPage(
			contextWithExtensions(mwn, ['WikibaseRepository']),
			mwn,
			'Plain Page',
		);

		expect(item).toBeNull();
	});

	it('returns undefined without a request when the wiki is not a Wikibase repository', async () => {
		const mock = createMockMwn();
		const mwn = mock as unknown as Mwn;

		const item = await sitelinkedItemForPage(
			contextWithExtensions(mwn, ['SomeOtherExtension']),
			mwn,
			'Plain Page',
		);

		expect(item).toBeUndefined();
		expect(mock.request).not.toHaveBeenCalled();
	});

	it('returns null and logs a warning when the lookup fails', async () => {
		const mock = createMockMwn({
			request: vi.fn().mockRejectedValue(new Error('boom')),
		});
		const mwn = mock as unknown as Mwn;
		const ctx = contextWithExtensions(mwn, ['WikibaseRepository']);

		const item = await sitelinkedItemForPage(ctx, mwn, 'Page');

		expect(item).toBeNull();
		expect(ctx.logger.warning).toHaveBeenCalled();
	});
});
