import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type {
	ContractDocument,
	FlowContract,
} from '../../../../src/tools/extensions/embeddable-content/fieldContract.ts';

// The cross-language half of the field contract: the pinned fixture (emitted
// by ronzz-wikibase, maintenance/emitFieldContract.php) must validate against
// the pinned meta-schema, and every field schema / create rule it carries must
// compile in Ajv 2020. The MCP compiles the SAME document at runtime from
// action=embeddable-contract; this test keeps the fixture, the meta-schema and
// the agreed JSON Schema vocabulary in step without a network fetch.

const contractDir = join(
	dirname(fileURLToPath(import.meta.url)),
	'../../../../src/tools/extensions/embeddable-content/contract',
);

const json = (name: string): Record<string, unknown> =>
	JSON.parse(readFileSync(join(contractDir, name), 'utf8')) as Record<string, unknown>;

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON fixture
const contract = json('field-contract.json') as unknown as ContractDocument;
const metaSchema = json('field-contract.schema.json');

const ajv = new Ajv2020({
	allErrors: true,
	strict: true,
	strictRequired: false,
	validateFormats: false,
});

function flowGroup(flow: FlowContract): Record<string, unknown> {
	return (flow.kinds ?? flow.classes ?? {}) as Record<string, unknown>;
}

describe('embeddable field contract (v3 fixture)', () => {
	it('validates the fixture against the pinned meta-schema', () => {
		const validate = ajv.compile(metaSchema);
		const valid = validate(contract);
		expect(valid, JSON.stringify(validate.errors)).toBe(true);
	});

	it('carries version 3 and all five flows', () => {
		expect(contract.version).toBe(3);
		expect(Object.keys(contract.flows)).toEqual([
			'special-content',
			'citation-source',
			'semantic-entity',
			'animation',
			'lego',
		]);
	});

	it('compiles every field schema and every create rule in Ajv 2020 strict mode', () => {
		for (const [flowName, flow] of Object.entries(contract.flows)) {
			for (const [field, schema] of Object.entries(flow.$defs)) {
				expect(() => ajv.compile(schema), `${flowName}/${field}`).not.toThrow();
				expect(schema.type, `${flowName}/${field} type`).toBeDefined();
				expect(schema.description, `${flowName}/${field} description`).toBeTruthy();
			}
			for (const [kind, entry] of Object.entries(flowGroup(flow))) {
				const typed = entry as {
					properties: Record<string, { $ref: string }>;
					create: Record<string, unknown>;
				};
				for (const [field, ref] of Object.entries(typed.properties)) {
					expect(ref).toEqual({ $ref: `#/$defs/${field}` });
					expect(flow.$defs[field], `${flowName}/${field} def`).toBeDefined();
				}
				const createSchema = {
					$defs: flow.$defs,
					type: 'object',
					properties: typed.properties,
					...typed.create,
				};
				expect(() => ajv.compile(createSchema), `${flowName}/${kind} create`).not.toThrow();
			}
		}
	});

	it('declares the hooks on the flows that need a client-side transform', () => {
		expect(contract.flows['semantic-entity'].hooks).toEqual({
			programmingLanguage: 'resolve-item-label',
		});
		expect(contract.flows['special-content'].hooks).toEqual({
			programmingLanguage: 'resolve-item-label',
		});
		expect(contract.flows['citation-source'].hooks).toEqual({
			accessFile: 'upload-access-file',
		});
		expect(contract.flows['animation'].hooks).toBeUndefined();
		expect(contract.flows['lego'].hooks).toBeUndefined();
	});

	it('expresses the create rules as JSON Schema (disjunctions and conditionals)', () => {
		const semantic = contract.flows['semantic-entity'];
		const kinds = semantic.kinds ?? {};
		expect(kinds['person'].create).toEqual({
			anyOf: [{ required: ['givenName'] }, { required: ['familyName'] }],
		});
		expect(kinds['collective'].create).toEqual({
			anyOf: [{ required: ['label'] }, { required: ['members'] }],
		});
		expect(kinds['other'].create).toEqual({ required: ['label', 'instanceOf'] });

		const source = contract.flows['citation-source'];
		expect(source.classes?.['law'].create).toEqual({
			required: ['referenceCode', 'content', 'parent'],
		});
		expect(source.classes?.['webpage'].create).toMatchObject({
			required: ['title', 'parent'],
			if: { properties: { language: { const: 'Other' } } },
			then: { required: ['otherLanguage'] },
		});
		const accessFile = source.$defs.accessFile as {
			required: string[];
			if: unknown;
			then: unknown;
		};
		expect(accessFile.required).toEqual(['filepath']);
		expect(accessFile.if).toEqual({
			required: ['internal'],
			properties: { internal: { const: false } },
		});
		expect(accessFile.then).toEqual({ required: ['license'] });

		const quotation = contract.flows['special-content'].kinds?.['quotation'];
		expect(quotation?.create).toEqual({ required: ['label', 'content'] });
		expect(quotation?.wikiOnly?.length).toBeGreaterThan(0);
	});

	it('records the clearable fields for the media flows', () => {
		expect(contract.flows['animation'].clearableFields).toContain('author');
		expect(contract.flows['lego'].clearableFields).toContain('manualPdf');
		// special-content and semantic-entity have no clear list.
		expect(contract.flows['special-content'].clearableFields).toBeUndefined();
		expect(contract.flows['semantic-entity'].clearableFields).toBeUndefined();
	});
});
