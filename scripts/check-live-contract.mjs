#!/usr/bin/env node
// Live conformance check for the LibreScienceTools (formerly EmbeddableContent)
// field contract.
//
// The running MCP server fetches the contract live from the wiki
// (`action=libresciencetools-contract`, legacy `action=embeddable-contract`)
// and compiles it with Ajv 2020. There is no
// pinned snapshot to keep in sync: this script fetches the same live contract,
// validates it against the published meta-schema and compiles every field
// schema and create rule with the same strict Ajv configuration. A failure
// means the wiki's contract cannot be consumed as-is.
//
// Usage:
//   WIKI_URL=https://librescience.org node scripts/check-live-contract.mjs
//
// Exit codes: 0 = valid and compilable, 1 = fetch failure or contract error.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';

const WIKI = (process.env.WIKI_URL ?? 'https://librescience.org').replace(/\/$/, '');
const metaSchemaPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'src/wikis/extensions/libresciencetools/contract/field-contract.schema.json',
);
const metaSchema = JSON.parse(readFileSync(metaSchemaPath, 'utf8'));

const actions = [
	{ action: 'libresciencetools-contract', key: 'libresciencetoolscontract' },
	{ action: 'embeddable-contract', key: 'embeddablecontract' },
];
let payload;
let lastError = '';
for (const candidate of actions) {
	const url = `${WIKI}/api.php?action=${candidate.action}&format=json&formatversion=2`;
	try {
		const response = await fetch(url, { headers: { accept: 'application/json' } });
		if (!response.ok) {
			lastError = `HTTP ${response.status} from ${url}`;
			continue;
		}
		const body = await response.json();
		const answer = body?.[candidate.key];
		if (answer !== undefined && answer.contract !== undefined) {
			payload = answer;
			break;
		}
		lastError = `The wiki did not answer action=${candidate.action} (${url}).`;
	} catch (error) {
		lastError = `Request failed (${url}): ${error.message}`;
	}
}
if (payload === undefined) {
	console.error(lastError);
	process.exit(1);
}
const contract = payload.contract;
if (payload.version !== 3 || contract.version !== 3) {
	console.error(
		`Unsupported contract version: response=${payload.version} contract=${contract.version}`,
	);
	process.exit(1);
}

const ajv = new Ajv2020({
	allErrors: true,
	strict: true,
	strictRequired: false,
	validateFormats: false,
});
const problems = [];

const validateMeta = ajv.compile(metaSchema);
if (!validateMeta(contract)) {
	for (const error of validateMeta.errors ?? []) {
		problems.push(`meta-schema ${error.instancePath || '(root)'}: ${error.message}`);
	}
}

let fieldCount = 0;
let groupCount = 0;
for (const [flowName, flow] of Object.entries(contract.flows ?? {})) {
	for (const [field, schema] of Object.entries(flow.$defs ?? {})) {
		fieldCount++;
		try {
			ajv.compile(schema);
		} catch (error) {
			problems.push(`${flowName}/${field}: field schema does not compile: ${error.message}`);
		}
		if (schema.type === undefined) {
			problems.push(`${flowName}/${field}: missing type`);
		}
		if (!schema.description) {
			problems.push(`${flowName}/${field}: missing description`);
		}
	}
	const groups = flow.kinds ?? flow.classes ?? {};
	for (const [kind, entry] of Object.entries(groups)) {
		groupCount++;
		const typed = entry;
		for (const [field, ref] of Object.entries(typed.properties ?? {})) {
			if (typeof ref?.$ref !== 'string' || ref.$ref !== `#/$defs/${field}`) {
				problems.push(
					`${flowName}/${kind}.${field}: property must be { $ref: "#/$defs/${field}" }`,
				);
			}
			if (flow.$defs?.[field] === undefined) {
				problems.push(`${flowName}/${kind}.${field}: field def is missing`);
			}
		}
		try {
			ajv.compile({
				$defs: flow.$defs,
				type: 'object',
				properties: typed.properties ?? {},
				...(typed.create ?? {}),
			});
		} catch (error) {
			problems.push(`${flowName}/${kind}: create rule does not compile: ${error.message}`);
		}
	}
}

if (problems.length > 0) {
	console.error(`Live field contract from ${WIKI} is not consumable:`);
	for (const problem of problems) {
		console.error(`  - ${problem}`);
	}
	process.exit(1);
}

console.log(
	`Live field contract from ${WIKI} OK (version ${contract.version}, hash ${payload.hash ?? '?'}, ` +
		`${Object.keys(contract.flows).length} flows, ${fieldCount} fields, ${groupCount} kinds/classes).`,
);
