import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData, assertStructuredError } from '../../../helpers/structuredResult.ts';
import {
	CONTRACT_TTL_MS,
	buildAddToolJsonSchema,
	clearContractCacheForTests,
	ensureContract,
	flowFieldNames,
	hookFor,
	seedContractForTests,
	validateCreateFields,
	type ContractDocument,
} from '../../../../src/wikis/extensions/libresciencetools/fieldContract.ts';
import { entityAdd } from '../../../../src/tools/extensions/entity/entity-add.ts';
import { sourceAdd } from '../../../../src/tools/extensions/source/source-add.ts';
import { TEST_FIELD_CONTRACT } from '../../../fixtures/field-contract.ts';

function fixtureCopy(): ContractDocument {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON round-trip clone
	return JSON.parse(JSON.stringify(TEST_FIELD_CONTRACT)) as ContractDocument;
}

const baseEdit = fakeContext().edit;

afterEach(() => {
	clearContractCacheForTests();
});

function contextWith(
	request: (params: unknown) => Promise<unknown>,
	submit?: ReturnType<typeof vi.fn>,
) {
	const submitMock =
		submit ??
		vi.fn().mockResolvedValue({
			semantic: { entityId: 'Q777', entityType: 'item', latestRevisionId: 12, created: true },
		});
	const mock = createMockMwn({ request: vi.fn(request) });
	const ctx = fakeContext({
		mwn: async () => mock as never,
		edit: { ...baseEdit, submit: submitMock as never },
	});
	return { ctx, mock, submit: submitMock };
}

describe('field contract resolution', () => {
	it('fetches the contract live, serves it from cache, and persists last-known-good', async () => {
		clearContractCacheForTests();
		const request = vi.fn().mockResolvedValue({
			libresciencetoolscontract: { version: 3, hash: 'h1', contract: fixtureCopy() },
		});
		const { ctx } = contextWith(request);

		const first = await ensureContract(ctx);
		expect(first.ok).toBe(true);
		if (first.ok) {
			expect(first.entry.status).toBe('live');
			expect(first.entry.hash).toBe('h1');
			expect(flowFieldNames(first.entry, 'semantic-entity')).toContain('dateOfBirth');
		}
		expect(request).toHaveBeenCalledWith({
			action: 'libresciencetools-contract',
			formatversion: '2',
		});

		// A fresh live contract is served from cache without another request.
		const second = await ensureContract(ctx);
		expect(second.ok).toBe(true);
		expect(request).toHaveBeenCalledTimes(1);

		const cacheDir = process.env.MCP_CONTRACT_CACHE_DIR ?? '';
		expect(existsSync(join(cacheDir, `${encodeURIComponent('test-wiki')}.json`))).toBe(true);
	});

	it('serves the last-known-good contract as stale when a refresh fails', async () => {
		clearContractCacheForTests();
		const seeded = seedContractForTests('test-wiki', fixtureCopy(), 'stale');
		const request = vi.fn().mockRejectedValue(new Error('wiki down'));
		const { ctx } = contextWith(request);

		const result = await ensureContract(ctx);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.entry.status).toBe('stale');
			expect(result.entry.hash).toBe(seeded.hash);
		}
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('reports an unknown contract as upstream_failure when no last-known-good exists', async () => {
		clearContractCacheForTests();
		const request = vi.fn().mockRejectedValue(new Error('wiki down'));
		const { ctx } = contextWith(request);
		const submit = vi.fn();

		const result = await entityAdd.handle(
			toolArgs(entityAdd, { kind: 'person', givenName: 'Ada' }),
			fakeContext({ ...ctx, edit: { ...baseEdit, submit } }),
		);
		const envelope = assertStructuredError(result, 'upstream_failure');
		expect(envelope.message).toContain('Field contract unavailable');
		expect(submit).not.toHaveBeenCalled();
	});

	it('refreshes a contract older than the TTL', async () => {
		clearContractCacheForTests();
		const seeded = seedContractForTests('test-wiki', fixtureCopy());
		// Age the cached entry past the TTL.
		(seeded as { fetchedAt: number }).fetchedAt = Date.now() - CONTRACT_TTL_MS - 1;
		const request = vi.fn().mockResolvedValue({
			libresciencetoolscontract: { version: 3, hash: 'h2', contract: fixtureCopy() },
		});
		const { ctx } = contextWith(request);

		const result = await ensureContract(ctx);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.entry.status).toBe('live');
			expect(result.entry.hash).toBe('h2');
		}
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('rejects an unsupported contract version', async () => {
		clearContractCacheForTests();
		const request = vi.fn().mockResolvedValue({
			libresciencetoolscontract: { version: 2, hash: 'old', contract: fixtureCopy() },
		});
		const { ctx } = contextWith(request);

		const result = await ensureContract(ctx);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toContain('contract version 2 is not supported');
		}
	});
});

describe('field contract compilation', () => {
	it('quarantines an unsupported field schema per field and keeps the rest', () => {
		clearContractCacheForTests();
		const doc = fixtureCopy();
		const semantic = doc.flows['semantic-entity'];
		semantic.$defs.mystery = {
			type: 'string',
			'x-unsupported': true,
			description: 'A field with an unsupported keyword.',
		};
		semantic.kinds!.person.properties.mystery = { $ref: '#/$defs/mystery' };
		doc.flows.animation.hooks = { author: 'not-a-real-hook' };

		const entry = seedContractForTests('quarantine-wiki', doc);
		expect(entry.quarantinedFields.has('semantic-entity/mystery')).toBe(true);
		expect(flowFieldNames(entry, 'semantic-entity')).not.toContain('mystery');
		expect(flowFieldNames(entry, 'semantic-entity')).toContain('givenName');

		// An unknown hook id leaves the field exposed and forwarded unchanged.
		expect(entry.unsupportedHooks.get('animation/author')).toBe('not-a-real-hook');
		expect(flowFieldNames(entry, 'animation')).toContain('author');
		expect(hookFor(entry, 'animation', 'author')).toBeUndefined();
		expect(
			hookFor(
				seedContractForTests('hook-wiki', fixtureCopy()),
				'semantic-entity',
				'programmingLanguage',
			),
		).toBe('resolve-item-label');
	});

	it('builds the tool schema from the contract (fields, extraFields, wiki, no pageKind)', () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const schema = buildAddToolJsonSchema(
			'semantic-entity',
			{ kind: z.string() },
			{ kindField: 'kind' },
		);
		const properties = schema.properties as Record<string, unknown>;
		expect(properties.givenName).toEqual({ $ref: '#/$defs/givenName' });
		expect(properties.dateOfBirth).toEqual({ $ref: '#/$defs/dateOfBirth' });
		expect(properties).not.toHaveProperty('pageKind');
		expect(properties).toHaveProperty('extraFields');
		expect(properties).toHaveProperty('wiki');
		expect(properties.kind).toMatchObject({
			type: 'string',
			enum: expect.arrayContaining(['person', 'software', 'other']),
		});
		expect(schema.additionalProperties).toBe(false);

		const ajv = new Ajv2020({
			allErrors: true,
			strict: true,
			strictRequired: false,
			validateFormats: false,
		});
		const validate = ajv.compile(schema);
		expect(
			validate({
				kind: 'person',
				givenName: 'Ada',
				dateOfBirth: '1815-12-10',
				extraFields: { orcid: '0000-0002' },
			}),
		).toBe(true);
		expect(validate({ kind: 'person', dateOfBirth: 'not-a-date' })).toBe(false);
		expect(validate({ kind: 'person', unknownTopLevel: 'x' })).toBe(false);
		expect(validate({ kind: 'not-a-kind' })).toBe(false);
	});

	it('names the kinds that expose each merged field in the schema description', () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const schema = buildAddToolJsonSchema(
			'semantic-entity',
			{ kind: z.string() },
			{ kindField: 'kind' },
		);
		const defs = schema.$defs as Record<string, { description?: string }>;
		// label is shared by software, collective and other — never person.
		expect(defs.label.description).toBe('Label. (kinds: collective, other, software)');
		expect(defs.givenName.description).toBe('Given name. (kinds: fictional-character, person)');
		expect(defs.givenName.description).not.toContain('collective');
		// The annotation is additive: the wiki's own description text is kept.
		expect(defs.dateOfBirth.description).toContain('Date of birth.');
	});

	it('still names the kinds when the field has no description', () => {
		clearContractCacheForTests();
		const doc = fixtureCopy();
		doc.flows['semantic-entity'].$defs.bare = { type: 'string' };
		doc.flows['semantic-entity'].kinds!.person.properties.bare = { $ref: '#/$defs/bare' };
		seedContractForTests('test-wiki', doc);
		const schema = buildAddToolJsonSchema(
			'semantic-entity',
			{ kind: z.string() },
			{ kindField: 'kind' },
		);
		const defs = schema.$defs as Record<string, { description?: string }>;
		expect(defs.bare.description).toBe('kinds: person');
	});

	it('advertises a field added to the contract without a code change', () => {
		clearContractCacheForTests();
		const doc = fixtureCopy();
		doc.flows['semantic-entity'].$defs.customField = {
			type: 'string',
			description: 'A brand-new wiki field.',
		};
		doc.flows['semantic-entity'].kinds!.person.properties.customField = {
			$ref: '#/$defs/customField',
		};
		seedContractForTests('test-wiki', doc);

		const schema = buildAddToolJsonSchema(
			'semantic-entity',
			{ kind: z.string() },
			{ kindField: 'kind' },
		);
		expect((schema.properties as Record<string, unknown>).customField).toEqual({
			$ref: '#/$defs/customField',
		});
	});
});

describe('create-time pre-check from the contract', () => {
	it('enforces the person name disjunction and the collective members waiver', () => {
		clearContractCacheForTests();
		const entry = seedContractForTests('check-wiki', fixtureCopy());
		expect(
			validateCreateFields(entry, 'semantic-entity', 'person', { givenName: 'Ada' }),
		).toBeUndefined();
		expect(
			validateCreateFields(entry, 'semantic-entity', 'person', { familyName: 'Lovelace' }),
		).toBeUndefined();
		expect(validateCreateFields(entry, 'semantic-entity', 'person', {})).toContain(
			'one of: givenName or familyName is required',
		);
		expect(
			validateCreateFields(entry, 'semantic-entity', 'collective', { members: 'Q1' }),
		).toBeUndefined();
		expect(validateCreateFields(entry, 'semantic-entity', 'collective', {})).toContain(
			'one of: label or members is required',
		);
		expect(validateCreateFields(entry, 'semantic-entity', 'other', { label: 'X' })).toContain(
			'missing required field "instanceOf"',
		);
	});

	it('enforces the citation-source conditional rules', () => {
		clearContractCacheForTests();
		const entry = seedContractForTests('check-wiki', fixtureCopy());
		expect(
			validateCreateFields(entry, 'citation-source', 'scholarly-article', { title: 'X' }),
		).toBeUndefined();
		expect(
			validateCreateFields(entry, 'citation-source', 'scholarly-article', {
				title: 'X',
				language: 'Other',
			}),
		).toContain('when language is "Other", otherLanguage is required');
		expect(
			validateCreateFields(entry, 'citation-source', 'scholarly-article', {
				title: 'X',
				language: 'Other',
				otherLanguage: 'Klingon',
			}),
		).toBeUndefined();
		expect(
			validateCreateFields(entry, 'citation-source', 'book', {
				title: 'X',
				accessFile: { filepath: '/tmp/a.pdf', internal: false },
			}),
		).toContain('accessFile: missing required field "license"');
		expect(
			validateCreateFields(entry, 'citation-source', 'book', {
				title: 'X',
				accessFile: { filepath: '/tmp/a.pdf', internal: false, license: 'Q1' },
			}),
		).toBeUndefined();
	});

	it('lets extraFields satisfy a required field and is forwarded by the handler', async () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const submit = vi.fn().mockResolvedValue({
			semantic: { entityId: 'Q779', entityType: 'item', latestRevisionId: 3, created: true },
		});
		const { ctx } = contextWith(vi.fn().mockResolvedValue({}), submit);

		const result = await entityAdd.handle(
			toolArgs(entityAdd, {
				kind: 'other',
				label: 'Any item',
				extraFields: { instanceOf: 'Q163' },
			}),
			ctx,
		);
		expect(submit).toHaveBeenCalledTimes(1);
		expect(submit.mock.calls[0][1]).toMatchObject({
			kind: 'other',
			label: 'Any item',
			instanceOf: 'Q163',
		});
		expect(submit.mock.calls[0][1]).not.toHaveProperty('extraFields');
		expect(assertStructuredData(result)).toMatchObject({ entityId: 'Q779', created: true });
	});

	it('rejects a create missing a required field before calling the wiki', async () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const submit = vi.fn();
		const { ctx } = contextWith(vi.fn().mockResolvedValue({}), submit);

		const result = await entityAdd.handle(toolArgs(entityAdd, { kind: 'person' }), ctx);
		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toContain('one of: givenName or familyName is required');
		expect(submit).not.toHaveBeenCalled();
	});
});

describe('behaviour hooks', () => {
	it('resolves a hooked field in extraFields (stale-session path)', async () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const submit = vi.fn().mockResolvedValue({
			semantic: { entityId: 'Q780', entityType: 'item', latestRevisionId: 4, created: true },
		});
		const request = vi.fn().mockResolvedValue({ search: [{ id: 'Q57', label: 'Python' }] });
		const { ctx } = contextWith(request, submit);

		await entityAdd.handle(
			toolArgs(entityAdd, {
				kind: 'software',
				label: 'Flameshot',
				extraFields: { programmingLanguage: 'Python' },
			}),
			ctx,
		);
		expect(submit.mock.calls[0][1]).toMatchObject({ programmingLanguage: 'Q57' });
		expect(submit.mock.calls[0][1]).not.toHaveProperty('extraFields');
	});

	it('refuses to pass the upload-access-file object hook through extraFields', async () => {
		clearContractCacheForTests();
		seedContractForTests('test-wiki', fixtureCopy());
		const submit = vi.fn();
		const { ctx } = contextWith(vi.fn().mockResolvedValue({}), submit);

		const result = await sourceAdd.handle(
			toolArgs(sourceAdd, {
				classKey: 'book',
				title: 'A Book',
				extraFields: { accessFile: JSON.stringify({ filepath: '/tmp/a.pdf', internal: true }) },
			}),
			ctx,
		);
		const envelope = assertStructuredError(result, 'invalid_input');
		expect(envelope.message).toMatch(/accessFile/);
		expect(submit).not.toHaveBeenCalled();
	});
});
