import { describe, it, expect, vi } from 'vitest';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData, assertStructuredError } from '../../../helpers/structuredResult.ts';
import { wikibaseRemoveStatement } from '../../../../src/tools/extensions/wikibase/wikibase-remove-statement.ts';

const baseEdit = fakeContext().edit;

function claim(id: string, property: string, value: unknown, type = 'string') {
	return {
		id,
		type: 'statement',
		rank: 'normal',
		mainsnak: {
			snaktype: 'value',
			property,
			datavalue: { type, value },
		},
	};
}

const ENTITY = {
	entities: {
		Q4666: {
			id: 'Q4666',
			type: 'item',
			lastrevid: 100,
			claims: {
				P12: [claim('Q4666$bad', 'P12', 'Q24540262')],
				P16: [claim('Q4666$doi', 'P16', '10.1098/rsta.1921.0006')],
				P54: [
					claim(
						'Q4666$publisher-1',
						'P54',
						{ 'entity-type': 'item', id: 'Q4663' },
						'wikibase-entityid',
					),
				],
			},
		},
	},
};

function routedMwn(entityResponse: unknown = ENTITY, datatype = 'external-id') {
	return createMockMwn({
		request: vi.fn((params: Record<string, unknown>) =>
			Promise.resolve(
				params.props === 'datatype'
					? { entities: { P12: { id: 'P12', type: 'property', datatype } } }
					: entityResponse,
			),
		),
	});
}

function contextWith(
	mock: ReturnType<typeof createMockMwn>,
	submit = vi.fn().mockResolvedValue({
		claims: [{ id: 'Q4666$bad' }],
		pageinfo: { lastrevid: 900 },
		success: 1,
	}),
) {
	return fakeContext({ mwn: async () => mock as never, edit: { ...baseEdit, submit } });
}

describe('wikibase-remove-statement', () => {
	it('removes a statement matched by property and value', async () => {
		const mock = routedMwn();
		const submit = vi.fn().mockResolvedValue({
			claims: [{ id: 'Q4666$bad' }],
			pageinfo: { lastrevid: 900 },
			success: 1,
		});
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: 'Q24540262',
			}),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'wbremoveclaims',
			claim: 'Q4666$bad',
		});
		expect(assertStructuredData(result)).toMatchObject({
			entityId: 'Q4666',
			propertyId: 'P12',
			removedStatementIds: ['Q4666$bad'],
			latestRevisionId: 900,
		});
	});

	it('removes an exact statement by statementId', async () => {
		const mock = routedMwn();
		const submit = vi.fn().mockResolvedValue({ pageinfo: { lastrevid: 901 } });
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, { entityId: 'Q4666', statementId: 'Q4666$bad' }),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'wbremoveclaims',
			claim: 'Q4666$bad',
		});
		expect(assertStructuredData(result).removedStatementIds).toEqual(['Q4666$bad']);
	});

	it('removes every statement of a property with all=true', async () => {
		const mock = routedMwn();
		const submit = vi.fn().mockResolvedValue({ pageinfo: { lastrevid: 902 } });
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, { entityId: 'Q4666', propertyId: 'P54', all: true }),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'wbremoveclaims',
			claim: 'Q4666$publisher-1',
		});
		expect(assertStructuredData(result).removedStatementIds).toEqual(['Q4666$publisher-1']);
	});

	it('refuses propertyId without a value or all=true', async () => {
		const mock = routedMwn();
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, { entityId: 'Q4666', propertyId: 'P12' }),
			ctx,
		);

		expect(assertStructuredError(result, 'invalid_input').message).toContain('all=true');
		expect(submit).not.toHaveBeenCalled();
	});

	it('refuses statementId combined with propertyId', async () => {
		const mock = routedMwn();
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				statementId: 'Q4666$bad',
				propertyId: 'P12',
			}),
			ctx,
		);

		assertStructuredError(result, 'invalid_input');
		expect(submit).not.toHaveBeenCalled();
	});

	it('reports a missing entity as not_found', async () => {
		const mock = routedMwn({ entities: { Q999: { id: 'Q999', missing: '' } } });
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q999',
				propertyId: 'P12',
				value: 'Q1',
			}),
			ctx,
		);

		expect(assertStructuredError(result, 'not_found').message).toContain('Q999');
	});

	it('reports no matching statement as not_found', async () => {
		const mock = routedMwn();
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: 'Q999',
			}),
			ctx,
		);

		expect(assertStructuredError(result, 'not_found').message).toContain('Q999');
		expect(submit).not.toHaveBeenCalled();
	});

	it('refuses a value for a datatype it cannot match', async () => {
		const mock = routedMwn(ENTITY, 'time');
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: '1921',
			}),
			ctx,
		);

		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('statementIds=true');
		expect(submit).not.toHaveBeenCalled();
	});

	it('refuses a non-item value for an item-typed property', async () => {
		const mock = routedMwn(ENTITY, 'wikibase-item');
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: 'human',
			}),
			ctx,
		);

		assertStructuredError(result, 'invalid_input');
		expect(submit).not.toHaveBeenCalled();
	});

	it('verifies the claims are gone when the write response is lost', async () => {
		const gone = {
			entities: {
				Q4666: {
					id: 'Q4666',
					type: 'item',
					lastrevid: 903,
					claims: {
						P12: [],
						P16: [claim('Q4666$doi', 'P16', '10.1098/rsta.1921.0006')],
					},
				},
			},
		};
		const request = vi
			.fn()
			.mockResolvedValueOnce(ENTITY)
			.mockResolvedValueOnce({ entities: { P12: { id: 'P12', datatype: 'external-id' } } })
			.mockResolvedValueOnce(gone);
		const mock = createMockMwn({ request });
		const submit = vi.fn().mockResolvedValue({ success: 1 });
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: 'Q24540262',
			}),
			ctx,
		);

		expect(assertStructuredData(result)).toMatchObject({
			removedStatementIds: ['Q4666$bad'],
			latestRevisionId: 903,
		});
	});

	it('reports a lost write whose claims are still present as upstream_failure', async () => {
		const request = vi
			.fn()
			.mockResolvedValueOnce(ENTITY)
			.mockResolvedValueOnce({ entities: { P12: { id: 'P12', datatype: 'external-id' } } })
			.mockResolvedValueOnce(ENTITY);
		const mock = createMockMwn({ request });
		const submit = vi.fn().mockResolvedValue({ success: 1 });
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				propertyId: 'P12',
				value: 'Q24540262',
			}),
			ctx,
		);

		const envelope = assertStructuredError(result, 'upstream_failure');
		expect(envelope.message).toContain('Q4666$bad');
		expect(envelope.message).toContain('retrying them is safe');
	});

	it('refuses more than 50 matched claims', async () => {
		const many = {
			entities: {
				Q1: {
					id: 'Q1',
					type: 'item',
					claims: {
						P1: Array.from({ length: 51 }, (_, i) => claim(`Q1$c${i}`, 'P1', `v${i}`)),
					},
				},
			},
		};
		const mock = createMockMwn({
			request: vi.fn().mockResolvedValue(many),
		});
		const submit = vi.fn();
		const ctx = contextWith(mock, submit);

		const result = await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, { entityId: 'Q1', propertyId: 'P1', all: true }),
			ctx,
		);

		expect(assertStructuredError(result, 'invalid_input').message).toContain('50');
		expect(submit).not.toHaveBeenCalled();
	});

	it('attributes the edit to the tool that made it, after the caller comment', async () => {
		const mock = routedMwn();
		const submit = vi.fn().mockResolvedValue({ pageinfo: { lastrevid: 904 } });
		const ctx = contextWith(mock, submit);

		await wikibaseRemoveStatement.handle(
			toolArgs(wikibaseRemoveStatement, {
				entityId: 'Q4666',
				statementId: 'Q4666$bad',
				comment: 'removing the wrong Wikidata ID',
			}),
			ctx,
		);

		expect(String(submit.mock.calls[0][1].summary)).toContain('removing the wrong Wikidata ID');
		expect(String(submit.mock.calls[0][1].summary)).toContain('wikibase-remove-statement');
	});
});
