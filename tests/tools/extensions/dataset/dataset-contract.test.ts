import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import {
	clearDatasetContractCacheForTests,
	ensureDatasetContract,
	seedDatasetContractForTests,
	type DatasetContractDocument,
} from '../../../../src/wikis/extensions/libresciencetools/datasetContract.ts';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import {
	TEST_DATASET_CONFORMANCE,
	TEST_DATASET_CONTRACT,
	TEST_DATASET_EXAMPLE,
	type DatasetConformanceCase,
} from '../../../fixtures/dataset-contract.ts';

// The cross-language half of the dataset contract: the schema fixture and the
// golden example must validate in Ajv 2020, and the live contract client must
// fetch, cache, serve stale last-known-good and project the store-field map.
// The golden contract files under tests/fixtures/dataset-contract/ are a
// test-only fixture copied from the wiki emitter.

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/dataset-contract');
const json = (name: string): Record<string, unknown> =>
	JSON.parse(readFileSync(join(root, name), 'utf8')) as Record<string, unknown>;

const validator = (name: string) =>
	new Ajv2020({ allErrors: true, strict: true, validateFormats: false }).compile(json(name));

function fixtureCopy(): DatasetContractDocument {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON round-trip clone
	return JSON.parse(JSON.stringify(TEST_DATASET_CONTRACT)) as DatasetContractDocument;
}

function contextWith(request: (params: unknown) => Promise<unknown>) {
	const mock = createMockMwn({ request: vi.fn(request) });
	return fakeContext({ mwn: async () => mock as never });
}

afterEach(() => {
	clearDatasetContractCacheForTests();
});

describe('dataset contract fixture', () => {
	it('validates the golden manifest example', () => {
		const validate = validator('dataset-manifest.schema.json');
		expect(validate(json('dataset-manifest.example.json')), JSON.stringify(validate.errors)).toBe(
			true,
		);
	});

	it('validates the envelope example and its report', () => {
		const validate = validator('dataset-envelope.schema.json');
		const example = json('dataset-envelope.example.json');
		expect(validate(example), JSON.stringify(validate.errors)).toBe(true);
	});

	it('accepts a table without footnotes and marks required arrays with minItems', () => {
		const doc = fixtureCopy();
		const table = (doc.manifest_schema as { properties: Record<string, Record<string, unknown>> })
			.properties.tables as unknown as {
			minItems: number;
			items: {
				required: string[];
				properties: Record<string, { minItems?: number }>;
			};
		};
		expect(table.minItems).toBe(1);
		expect(table.items.properties.columns?.minItems).toBe(1);
		expect(table.items.properties.observations?.minItems).toBe(1);
		expect(table.items.required).not.toContain('footnotes');
		const example = JSON.parse(JSON.stringify(TEST_DATASET_EXAMPLE)) as {
			tables: { footnotes: unknown[]; observations: { footnote_keys: string[] }[] }[];
		};
		example.tables[0]!.footnotes = [];
		for (const obs of example.tables[0]!.observations) {
			obs.footnote_keys = [];
		}
		const validate = validator('dataset-manifest.schema.json');
		expect(validate(example), JSON.stringify(validate.errors)).toBe(true);
	});

	it('pins the same manifest version as the store map', () => {
		const store = json('dataset-store-fields.json') as { manifest_version: string };
		expect(store.manifest_version).toBe(TEST_DATASET_CONTRACT.manifest_version);
	});
});

// RFC 6902 add/remove/replace subset used by the conformance corpus
// (mirrored in ronzz-wikibase tests/Unit/DatasetConformanceTest.php and in
// scripts/check-live-dataset-contract.mjs).
function applyPatch(
	document: Record<string, unknown>,
	operations: DatasetConformanceCase['patch'],
): Record<string, unknown> {
	const doc = JSON.parse(JSON.stringify(document)) as Record<string, unknown>;
	for (const operation of operations ?? []) {
		if (!operation.path.startsWith('/')) {
			throw new Error(`invalid JSON pointer: ${operation.path}`);
		}
		const segments = operation.path
			.slice(1)
			.split('/')
			.map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
		const last = segments.pop();
		if (last === undefined) {
			throw new Error(`empty JSON pointer: ${operation.path}`);
		}
		let node: unknown = doc;
		for (const segment of segments) {
			if (Array.isArray(node)) {
				node = node[Number(segment)];
			} else if (typeof node === 'object' && node !== null) {
				node = (node as Record<string, unknown>)[segment];
			} else {
				throw new Error(`patch path traverses a non-container: ${operation.path}`);
			}
		}
		if (Array.isArray(node)) {
			if (last === '-') {
				node.push(operation.value);
				continue;
			}
			const index = Number(last);
			if (operation.op === 'remove') {
				node.splice(index, 1);
			} else if (operation.op === 'add') {
				node.splice(index, 0, operation.value);
			} else {
				node[index] = operation.value;
			}
		} else if (typeof node === 'object' && node !== null) {
			const record = node as Record<string, unknown>;
			if (operation.op === 'remove') {
				delete record[last];
			} else {
				record[last] = operation.value;
			}
		} else {
			throw new Error(`patch path traverses a non-container: ${operation.path}`);
		}
	}
	return doc;
}

describe('dataset conformance corpus', () => {
	const validateManifest = validator('dataset-manifest.schema.json');

	it('is well formed and pinned to the contract version', () => {
		expect(TEST_DATASET_CONFORMANCE.corpus_version).toBe(1);
		expect(TEST_DATASET_CONFORMANCE.manifest_version).toBe(TEST_DATASET_CONTRACT.manifest_version);
		expect(TEST_DATASET_CONFORMANCE.base).toBe('dataset-manifest.example.json');
		expect(TEST_DATASET_CONFORMANCE.cases.length).toBeGreaterThan(0);
		const names = TEST_DATASET_CONFORMANCE.cases.map((c) => c.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it('matches the schema and client apply pre-check outcomes for every case', () => {
		clearDatasetContractCacheForTests();
		const entry = seedDatasetContractForTests('test-wiki', fixtureCopy());
		for (const testCase of TEST_DATASET_CONFORMANCE.cases) {
			const manifest = applyPatch(TEST_DATASET_EXAMPLE, testCase.patch);
			const schemaValid = validateManifest(manifest);
			expect(schemaValid, `${testCase.name}: ${JSON.stringify(validateManifest.errors)}`).toBe(
				testCase.schema === 'valid',
			);
			expect(entry.validateManifest(manifest) === undefined).toBe(testCase.schema === 'valid');

			const missingApply = entry.requiredForApply.filter(
				(path) => !entry.requiredFieldOk(manifest, path),
			);
			const clientApply = testCase.schema === 'valid' && missingApply.length === 0;
			expect(clientApply, `${testCase.name}: missing apply fields ${missingApply.join(', ')}`).toBe(
				testCase.client_apply === 'ok',
			);

			const errorText = [
				JSON.stringify(validateManifest.errors ?? []),
				...missingApply.map((path) => `missing apply field ${path}`),
			].join('\n');
			for (const token of testCase.client_errors) {
				expect(errorText, `${testCase.name}: no client error mentions "${token}"`).toContain(token);
			}
		}
	});
});

describe('dataset contract resolution', () => {
	it('fetches the contract live, serves it from cache, and persists last-known-good', async () => {
		clearDatasetContractCacheForTests();
		const request = vi.fn().mockResolvedValue({
			libresciencetoolsdatasetcontract: {
				version: '1.0',
				hash: 'dh1',
				contract: fixtureCopy(),
			},
		});
		const ctx = contextWith(request);

		const first = await ensureDatasetContract(ctx);
		expect(first.ok).toBe(true);
		if (first.ok) {
			expect(first.entry.status).toBe('live');
			expect(first.entry.hash).toBe('dh1');
			expect(first.entry.manifestVersion).toBe('1.0');
			expect(first.entry.topLevelKeys).toEqual(['manifest_version', 'dataset', 'tables']);
			expect(first.entry.requiredForApply).toContain('tables[].pdf_sha1');
			expect(first.entry.requiredForValidate).toContain('dataset.title');
			expect(first.entry.requiredForValidate).not.toContain('tables[].pdf_sha1');
			expect(first.entry.validateManifest(TEST_DATASET_EXAMPLE)).toBeUndefined();
			expect(first.entry.validateManifest({ manifest_version: '1.0' })).toBeTruthy();
		}
		expect(request).toHaveBeenCalledWith({
			action: 'libresciencetools-dataset-contract',
			formatversion: '2',
		});

		// A fresh live contract is served from cache without another request.
		const second = await ensureDatasetContract(ctx);
		expect(second.ok).toBe(true);
		expect(request).toHaveBeenCalledTimes(1);

		const cacheDir = process.env.MCP_CONTRACT_CACHE_DIR ?? '';
		expect(
			existsSync(join(cacheDir, 'dataset-contracts', `${encodeURIComponent('test-wiki')}.json`)),
		).toBe(true);
	});

	it('serves the last-known-good contract as stale when a refresh fails', async () => {
		clearDatasetContractCacheForTests();
		const seeded = seedDatasetContractForTests('test-wiki', fixtureCopy(), 'stale');
		const request = vi.fn().mockRejectedValue(new Error('wiki down'));
		const ctx = contextWith(request);

		const result = await ensureDatasetContract(ctx);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.entry.status).toBe('stale');
			expect(result.entry.hash).toBe(seeded.hash);
		}
		expect(request).toHaveBeenCalledTimes(1);
	});

	it('rejects an unsupported contract version', async () => {
		clearDatasetContractCacheForTests();
		const request = vi.fn().mockResolvedValue({
			libresciencetoolsdatasetcontract: {
				version: '2.0',
				hash: 'dh2',
				contract: fixtureCopy(),
			},
		});
		const result = await ensureDatasetContract(contextWith(request));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.message).toContain('contract version 2.0 is not supported');
		}
	});

	it('treats required item-scoped fields as vacuously satisfied on empty arrays', () => {
		const entry = seedDatasetContractForTests('test-wiki', fixtureCopy());
		const doc = JSON.parse(JSON.stringify(TEST_DATASET_EXAMPLE)) as {
			tables: {
				footnotes: unknown[];
				observations: { footnote_keys: string[] }[];
			}[];
		};
		doc.tables[0]!.footnotes = [];
		for (const obs of doc.tables[0]!.observations) {
			obs.footnote_keys = [];
		}
		const manifest = doc as unknown as Record<string, unknown>;
		expect(entry.requiredFieldOk(manifest, 'tables[].footnotes[].footnote_key')).toBe(true);
		const missingApply = entry.requiredForApply.filter(
			(path) => !entry.requiredFieldOk(manifest, path),
		);
		expect(missingApply).toEqual([]);
		// An absent optional array is vacuously satisfied too (never demands the array).
		const omitted = JSON.parse(JSON.stringify(TEST_DATASET_EXAMPLE)) as {
			tables: { footnotes?: unknown[]; observations: { footnote_keys: string[] }[] }[];
		};
		delete omitted.tables[0]!.footnotes;
		for (const obs of omitted.tables[0]!.observations) {
			obs.footnote_keys = [];
		}
		expect(
			entry.requiredForApply.filter(
				(path) => !entry.requiredFieldOk(omitted as unknown as Record<string, unknown>, path),
			),
		).toEqual([]);
		// A missing item-scoped leaf on an existing item still fails.
		const broken = JSON.parse(JSON.stringify(TEST_DATASET_EXAMPLE)) as {
			tables: { pdf_sha1?: string }[];
		};
		delete broken.tables[0]!.pdf_sha1;
		expect(
			entry.requiredFieldOk(broken as unknown as Record<string, unknown>, 'tables[].pdf_sha1'),
		).toBe(false);
	});
});
