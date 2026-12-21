import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	seedContractForTests,
	type ContractDocument,
} from '../src/tools/extensions/embeddable-content/fieldContract.ts';

// Silence logger output during vitest runs so structured JSON lines
// don't leak into the reporter between test names. Tests that assert
// on stderr output override this with vi.stubEnv('MCP_LOG_LEVEL', 'debug').
process.env.MCP_LOG_LEVEL = 'silent';
process.env.MCP_CONTRACT_CACHE_DIR = join(tmpdir(), `mcp-field-contract-tests-${process.pid}`);

// A writable, per-run contract cache dir so tests never touch a real cache.
const setupDir = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(
	setupDir,
	'../src/tools/extensions/embeddable-content/contract/field-contract.json',
);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON fixture emitted by ronzz-wikibase
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as ContractDocument;

// Seed the fixture contract for the wiki keys the test helpers use, so the
// contract-driven tools have a live schema without any network fetch. Tests
// that exercise fetch/quarantine/staleness call clearContractCacheForTests()
// and seed their own.
for (const wikiKey of ['test-wiki', 'wiki-key', 'fr.wikipedia.org', 'de.wikipedia.org']) {
	seedContractForTests(wikiKey, fixture);
}
