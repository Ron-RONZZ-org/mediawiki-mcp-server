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
// Usage:
//   WIKI_URL=https://librescience.org node scripts/check-live-dataset-contract.mjs
//
// Exit codes: 0 = valid and compilable, 1 = fetch failure or contract error.

import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsPlugin from 'ajv-formats';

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
if (problems.length === 0) {
	for (const key of ['manifest_schema', 'envelope_schema', 'validation_report_schema']) {
		try {
			ajv.compile(contract[key]);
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

if (problems.length > 0) {
	console.error(`Live dataset contract from ${WIKI} is not consumable:`);
	for (const problem of problems) {
		console.error(`  - ${problem}`);
	}
	process.exit(1);
}

console.log(
	`Live dataset contract from ${WIKI} OK (version ${payload.version}, hash ${payload.hash}, ` +
		`${Object.keys(contract.store_fields.fields).length} store fields).`,
);
