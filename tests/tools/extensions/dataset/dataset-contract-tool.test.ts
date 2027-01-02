import { afterEach, describe, it, expect, vi } from 'vitest';
import { datasetContract } from '../../../../src/tools/extensions/dataset/dataset-contract.ts';
import {
	clearDatasetContractCacheForTests,
	seedDatasetContractForTests,
	type DatasetContractDocument,
} from '../../../../src/wikis/extensions/libresciencetools/datasetContract.ts';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { assertStructuredData } from '../../../helpers/structuredResult.ts';
import { TEST_DATASET_CONTRACT } from '../../../fixtures/dataset-contract.ts';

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

describe('dataset-contract', () => {
	it('reports the live contract version, hash, source and fetch time', async () => {
		clearDatasetContractCacheForTests();
		const request = vi.fn().mockResolvedValue({
			libresciencetoolsdatasetcontract: {
				version: '1.0',
				hash: 'dh1',
				contract: fixtureCopy(),
			},
		});
		const ctx = contextWith(request);

		const result = await datasetContract.handle({}, ctx);

		expect(request).toHaveBeenCalledWith({
			action: 'libresciencetools-dataset-contract',
			formatversion: '2',
		});
		const data = assertStructuredData(result) as Record<string, unknown>;
		expect(data.manifest_version).toBe('1.0');
		expect(data.hash).toBe('dh1');
		expect(data.source).toBe('live');
		expect(typeof data.fetched_at).toBe('string');
		expect(Number.isNaN(Date.parse(data.fetched_at as string))).toBe(false);
	});

	it('reports stale when only the last-known-good cache is available', async () => {
		const seeded = seedDatasetContractForTests('test-wiki', fixtureCopy(), 'stale');
		const ctx = contextWith(vi.fn().mockRejectedValue(new Error('wiki down')));

		const result = await datasetContract.handle({}, ctx);

		const data = assertStructuredData(result) as Record<string, unknown>;
		expect(data.source).toBe('stale');
		expect(data.hash).toBe(seeded.hash);
	});

	it('returns an upstream_failure when no contract is available', async () => {
		const ctx = contextWith(vi.fn().mockRejectedValue(new Error('wiki down')));

		const result = await datasetContract.handle({}, ctx);

		expect(result.isError).toBe(true);
	});
});
