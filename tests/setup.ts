import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedContractForTests } from '../src/wikis/extensions/libresciencetools/fieldContract.ts';
import { seedDatasetContractForTests } from '../src/wikis/extensions/libresciencetools/datasetContract.ts';
import { TEST_DATASET_CONTRACT } from './fixtures/dataset-contract.ts';
import { TEST_FIELD_CONTRACT } from './fixtures/field-contract.ts';

// Silence logger output during vitest runs so structured JSON lines
// don't leak into the reporter between test names. Tests that assert
// on stderr output override this with vi.stubEnv('MCP_LOG_LEVEL', 'debug').
process.env.MCP_LOG_LEVEL = 'silent';
process.env.MCP_CONTRACT_CACHE_DIR = join(tmpdir(), `mcp-field-contract-tests-${process.pid}`);

// Seed the synthetic test contract for the wiki keys the test helpers use,
// so the contract-driven tools have a schema without any network fetch. Tests
// that exercise fetch/quarantine/staleness call clearContractCacheForTests()
// and seed their own. The running server fetches the live contract from the
// wiki; this fixture is test-only and is never kept in sync with the wiki.
for (const wikiKey of ['test-wiki', 'wiki-key', 'fr.wikipedia.org', 'de.wikipedia.org']) {
	seedContractForTests(wikiKey, TEST_FIELD_CONTRACT);
	seedDatasetContractForTests(wikiKey, TEST_DATASET_CONTRACT);
}
