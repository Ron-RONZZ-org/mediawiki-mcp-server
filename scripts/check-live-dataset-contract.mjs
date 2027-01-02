#!/usr/bin/env node
// Live conformance check for the LibreScienceTools curated-dataset contract.
//
// The running MCP server fetches the contract live from the wiki
// (`action=libresciencetools-dataset-contract`) and compiles its manifest
// schema with Ajv 2020. This script fetches the same live contract, checks the
// payload shape, compiles the manifest / envelope / validation-report schemas
// with the same strict Ajv configuration and verifies the store-field map.
// A failure means the wiki's dataset contract cannot be consumed as-is.
//
// It also runs the pinned conformance corpus (tests/fixtures/dataset-contract/
// dataset-conformance.json, a copy of ronzz-wikibase
// extensions/LibreScienceTools/contract/dataset-conformance.json) against the
// live manifest schema, and compares the pinned fixtures with the upstream
// files in ronzz-wikibase so a stale fixture fails this check instead of
// drifting silently.
//
// Usage:
//   WIKI_URL=https://librescience.org node scripts/check-live-dataset-contract.mjs
//
// Environment overrides:
//   WIKIBASE_RAW_BASE  upstream contract directory (default: the ronzz-wikibase
//                      main branch on raw.githubusercontent.com; set to "" to
//                      skip the upstream fixture comparison)
//   SKIP_UPSTREAM=1    skip the upstream fixture comparison
//
// Exit codes: 0 = valid and compilable, 1 = fetch failure or contract error.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsPlugin from 'ajv-formats';

const FIXTURES = join(
	dirname(fileURLToPath(import.meta.url)),
	'../tests/fixtures/dataset-contract',
);
const PINNED_FILES = [
	'dataset-manifest.schema.json',
	'dataset-envelope.schema.json',
	'validation-report.schema.json',
	'dataset-store-fields.json',
	'dataset-manifest.example.json',
	'dataset-conformance.json',
];
const UPSTREAM = (
	process.env.WIKIBASE_RAW_BASE ??
	'https://raw.githubusercontent.com/Ron-RONZZ-org/ronzz-wikibase/main/extensions/LibreScienceTools/contract'
).replace(/\/$/, '');

const WIKI = (process.env.WIKI_URL ?? 'https://librescience.org').replace(/\/$/, '');
const url = `${WIKI}/api.php?action=libresciencetools-dataset-contract&format=json&formatversion=2`;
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
const payload = body?.libresciencetoolsdatasetcontract;
if (payload === undefined || payload.contract === undefined) {
	console.error(`The wiki did not answer action=libresciencetools-dataset-contract (${url}).`);
	process.exit(1);
}
if (payload.version !== '1.0' || payload.contract.manifest_version !== '1.0') {
	console.error(
		`Unsupported dataset contract version: response=${payload.version} contract=${payload.contract.manifest_version}`,
	);
	process.exit(1);
}
if (typeof payload.hash !== 'string' || payload.hash === '') {
	console.error('The dataset contract response carries no hash.');
	process.exit(1);
}

const contract = payload.contract;
const addFormats = addFormatsPlugin;
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
const problems = [];

for (const key of [
	'manifest_schema',
	'envelope_schema',
	'validation_report_schema',
	'store_fields',
]) {
	if (contract[key] === undefined || contract[key] === null) {
		problems.push(`contract is missing ${key}`);
	}
}
const validators = {};
if (problems.length === 0) {
	for (const key of ['manifest_schema', 'envelope_schema', 'validation_report_schema']) {
		try {
			validators[key] = ajv.compile(contract[key]);
		} catch (error) {
			problems.push(`${key} does not compile: ${error.message}`);
		}
	}
	const fields = contract.store_fields?.fields;
	if (typeof fields !== 'object' || fields === null) {
		problems.push('store_fields.fields is missing');
	} else {
		const paths = Object.keys(fields);
		if (paths.length === 0) {
			problems.push('store_fields.fields is empty');
		}
		for (const [path, meta] of Object.entries(fields)) {
			if (!Array.isArray(meta?.requiredFor)) {
				problems.push(`store_fields.fields.${path} has no requiredFor array`);
			}
		}
	}
}

if (problems.length === 0) {
	const example = JSON.parse(readFileSync(join(FIXTURES, 'dataset-manifest.example.json'), 'utf8'));
	const corpus = JSON.parse(readFileSync(join(FIXTURES, 'dataset-conformance.json'), 'utf8'));
	const validateManifest = validators.manifest_schema;

	if (!validateManifest(example)) {
		problems.push(
			`the pinned manifest example no longer validates against the live schema: ${JSON.stringify(validateManifest.errors)}`,
		);
	}
	for (const testCase of corpus.cases) {
		const doc = applyPatch(example, testCase.patch);
		const valid = validateManifest(doc);
		if (valid !== (testCase.schema === 'valid')) {
			problems.push(
				`conformance case ${testCase.name}: live schema says ${valid ? 'valid' : 'invalid'}, ` +
					`corpus says ${testCase.schema} (${JSON.stringify(validateManifest.errors)})`,
			);
		}
	}

	if (process.env.SKIP_UPSTREAM !== '1') {
		for (const name of PINNED_FILES) {
			const upstreamUrl = `${UPSTREAM}/${name}`;
			let upstreamText;
			try {
				const res = await fetch(upstreamUrl, { headers: { accept: 'application/json' } });
				if (!res.ok) {
					problems.push(`upstream fixture ${name}: HTTP ${res.status} from ${upstreamUrl}`);
					continue;
				}
				upstreamText = await res.text();
			} catch (error) {
				console.warn(`WARNING: could not compare upstream fixture ${name}: ${error.message}`);
				continue;
			}
			let upstream;
			try {
				upstream = JSON.parse(upstreamText);
			} catch (error) {
				problems.push(`upstream fixture ${name} is not valid JSON: ${error.message}`);
				continue;
			}
			const pinned = JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
			if (!deepEqual(pinned, upstream)) {
				problems.push(
					`fixture drift: tests/fixtures/dataset-contract/${name} differs from ${upstreamUrl} — refresh the fixture`,
				);
			}
		}
	}
}

if (problems.length > 0) {
	console.error(`Live dataset contract from ${WIKI} is not consumable:`);
	for (const problem of problems) {
		console.error(`  - ${problem}`);
	}
	process.exit(1);
}

console.log(
	`Live dataset contract from ${WIKI} OK (version ${payload.version}, hash ${payload.hash}, ` +
		`${Object.keys(contract.store_fields.fields).length} store fields, ` +
		`${corpusCaseCount()} conformance cases).`,
);

// RFC 6902 add/remove/replace subset used by the conformance corpus
// (mirrored in ronzz-wikibase tests/Unit/DatasetConformanceTest.php and in
// tests/tools/extensions/dataset/dataset-contract.test.ts).
function applyPatch(document, operations) {
	const doc = JSON.parse(JSON.stringify(document));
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
		let node = doc;
		for (const segment of segments) {
			if (Array.isArray(node)) {
				node = node[Number(segment)];
			} else if (typeof node === 'object' && node !== null) {
				node = node[segment];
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
			if (operation.op === 'remove') {
				delete node[last];
			} else {
				node[last] = operation.value;
			}
		} else {
			throw new Error(`patch path traverses a non-container: ${operation.path}`);
		}
	}
	return doc;
}

function deepEqual(a, b) {
	if (a === b) {
		return true;
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
	}
	if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
		const keys = Object.keys(a);
		if (keys.length !== Object.keys(b).length) {
			return false;
		}
		return keys.every((key) => deepEqual(a[key], b[key]));
	}
	return false;
}

function corpusCaseCount() {
	const corpus = JSON.parse(readFileSync(join(FIXTURES, 'dataset-conformance.json'), 'utf8'));
	return corpus.cases.length;
}
