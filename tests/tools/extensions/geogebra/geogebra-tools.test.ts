import { describe, it, expect, vi } from 'vitest';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData } from '../../../helpers/structuredResult.ts';
import { createGeogebra } from '../../../../src/tools/extensions/geogebra/create-geogebra.ts';
import { updateGeogebra } from '../../../../src/tools/extensions/geogebra/update-geogebra.ts';

const CREATED = {
	content: {
		entityId: 'Q4605',
		pageTitle: 'GeoGebra:Triangle/Centroid',
		pageRevisionId: 21,
		missingAuthorship: '1',
		created: '1',
	},
};

const UPDATED = {
	content: {
		entityId: 'Q4605',
		pageTitle: 'GeoGebra:Triangle/Centroid',
		pageRevisionId: 22,
		missingAuthorship: '',
		updated: '1',
	},
};

const baseEdit = fakeContext().edit;

function contextWith(result: unknown = CREATED) {
	const submit = vi.fn().mockResolvedValue(result);
	const mock = createMockMwn({ request: vi.fn(() => ({})) });
	const ctx = fakeContext({ mwn: async () => mock as never, edit: { ...baseEdit, submit } });
	return { ctx, submit };
}

describe('create-geogebra', () => {
	it('forwards the page, the commands and the facts to action=addmediainfo', async () => {
		const { ctx, submit } = contextWith();

		const result = await createGeogebra.handle(
			toolArgs(createGeogebra, {
				page: 'Triangle/Centroid',
				content: 'A = (1, 2)\nB = (3, 4)',
				attributedTo: 'Q147, Q4568',
				license: 'Q613',
				topic: 'Q3394',
			}),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'addmediainfo',
			type: 'geogebra',
			page: 'Triangle/Centroid',
			content: 'A = (1, 2)\nB = (3, 4)',
			attributedTo: 'Q147, Q4568',
			license: 'Q613',
			topic: 'Q3394',
		});
		expect(assertStructuredData(result)).toMatchObject({
			pageTitle: 'GeoGebra:Triangle/Centroid',
			entityId: 'Q4605',
			pageRevisionId: 21,
			missingAuthorship: true,
			created: true,
		});
	});

	it('omits blank optional fields', async () => {
		const { ctx, submit } = contextWith();

		await createGeogebra.handle(
			toolArgs(createGeogebra, {
				page: 'X',
				content: 'A = (1, 2)',
				author: '',
				license: '',
			}),
			ctx,
		);

		const params = submit.mock.calls[0][1];
		expect(params.author).toBeUndefined();
		expect(params.license).toBeUndefined();
	});

	it('reports a lost response as an invalid input instead of a success', async () => {
		const { ctx } = contextWith({});

		const result = await createGeogebra.handle(
			toolArgs(createGeogebra, { page: 'X', content: 'A = (1, 2)' }),
			ctx,
		);

		expect(result.isError).toBe(true);
	});
});

describe('update-geogebra', () => {
	it('sends update=1 and the clear list', async () => {
		const { ctx, submit } = contextWith(UPDATED);

		const result = await updateGeogebra.handle(
			toolArgs(updateGeogebra, {
				page: 'Triangle/Centroid',
				license: 'Q613',
				clear: ['author', 'sourceUrl'],
			}),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'addmediainfo',
			type: 'geogebra',
			update: '1',
			page: 'Triangle/Centroid',
			license: 'Q613',
			clear: 'author,sourceUrl',
		});
		expect(assertStructuredData(result)).toMatchObject({
			pageTitle: 'GeoGebra:Triangle/Centroid',
			entityId: 'Q4605',
			missingAuthorship: false,
			updated: true,
		});
	});

	it('keeps the page content when none is supplied', async () => {
		const { ctx, submit } = contextWith(UPDATED);

		await updateGeogebra.handle(toolArgs(updateGeogebra, { page: 'X', author: 'Ada' }), ctx);

		expect(submit.mock.calls[0][1].content).toBeUndefined();
	});
});
