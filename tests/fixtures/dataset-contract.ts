import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatasetContractDocument } from '../../src/wikis/extensions/libresciencetools/datasetContract.ts';

// Test-only fixture: a copy of the wiki-emitted dataset contract used to seed
// the live-contract cache in tests. The running server fetches the contract
// live from the wiki; this fixture is never kept in sync automatically.
const root = join(dirname(fileURLToPath(import.meta.url)), 'dataset-contract');

function readJson(name: string): unknown {
	return JSON.parse(readFileSync(join(root, name), 'utf8')) as unknown;
}

export const TEST_DATASET_CONTRACT = {
	manifest_version: '1.0',
	manifest_schema: readJson('dataset-manifest.schema.json'),
	envelope_schema: readJson('dataset-envelope.schema.json'),
	validation_report_schema: readJson('validation-report.schema.json'),
	store_fields: readJson('dataset-store-fields.json'),
} as DatasetContractDocument;

export const TEST_DATASET_EXAMPLE = readJson('dataset-manifest.example.json') as Record<
	string,
	unknown
>;

export interface DatasetConformanceCase {
	name: string;
	description?: string;
	patch?: { op: 'add' | 'remove' | 'replace'; path: string; value?: unknown }[];
	schema: 'valid' | 'invalid';
	wiki_validate: 'ok' | 'errors';
	wiki_apply: 'ok' | 'errors';
	client_apply: 'ok' | 'errors';
	wiki_errors: string[];
	client_errors: string[];
}

export interface DatasetConformanceCorpus {
	corpus_version: number;
	manifest_version: string;
	base: string;
	cases: DatasetConformanceCase[];
}

// Pinned copy of ronzz-wikibase extension/LibreScienceTools/contract/dataset-conformance.json
// (refreshed together with the other dataset contract fixtures; the weekly
// live-contract check compares it with the upstream copy and runs it against
// the live manifest schema).
export const TEST_DATASET_CONFORMANCE = readJson(
	'dataset-conformance.json',
) as DatasetConformanceCorpus;
