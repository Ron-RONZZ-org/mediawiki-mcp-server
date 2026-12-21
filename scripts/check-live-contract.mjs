#!/usr/bin/env node
// Compares the pinned EmbeddableContent field contract fixture against a live
// wiki's action=embeddable-contract. The running MCP server fetches the live
// contract itself, so this is only the cross-repo drift guard: a wiki that
// emits a different contract than the committed fixture is reported here.
//
// Usage:
//   WIKI_URL=https://librescience.org node scripts/check-live-contract.mjs
//
// Exit codes: 0 = match, 1 = drift or a request failure.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIKI = (process.env.WIKI_URL ?? 'https://librescience.org').replace(/\/$/, '');
const contractPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'src/tools/extensions/embeddable-content/contract/field-contract.json',
);
const fixture = JSON.parse(readFileSync(contractPath, 'utf8'));

const url = `${WIKI}/api.php?action=embeddable-contract&format=json&formatversion=2`;
let response;
try {
	response = await fetch(url, { headers: { accept: 'application/json' } });
} catch (error) {
	console.error(`Request failed (${url}): ${error.message}`);
	process.exit(1);
}
if (!response.ok) {
	console.error(`HTTP ${response.status} from ${url}`);
	process.exit(1);
}
const body = await response.json();
const payload = body?.embeddablecontract;
if (payload === undefined || payload.contract === undefined) {
	console.error(`The wiki did not answer action=embeddable-contract (${url}).`);
	process.exit(1);
}

function differences(expected, actual, path = '') {
	const out = [];
	if (JSON.stringify(expected) === JSON.stringify(actual)) {
		return out;
	}
	if (
		typeof expected !== 'object' ||
		expected === null ||
		typeof actual !== 'object' ||
		actual === null ||
		Array.isArray(expected) !== Array.isArray(actual)
	) {
		out.push(
			`${path || '(root)'}: fixture=${JSON.stringify(expected)} live=${JSON.stringify(actual)}`,
		);
		return out;
	}
	const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
	for (const key of keys) {
		const child = path === '' ? key : `${path}.${key}`;
		if (!(key in expected)) {
			out.push(`${child}: live-only`);
		} else if (!(key in actual)) {
			out.push(`${child}: fixture-only`);
		} else {
			out.push(...differences(expected[key], actual[key], child));
		}
	}
	return out;
}

const problems = differences(fixture, payload.contract);
if (problems.length > 0) {
	console.error(`Contract drift against ${WIKI}:`);
	for (const problem of problems) {
		console.error(`  - ${problem}`);
	}
	console.error('\nRefresh the fixture from ronzz-wikibase (see contract/README.md).');
	process.exit(1);
}
console.log(`Contract matches ${WIKI} (hash ${payload.hash}).`);
