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
