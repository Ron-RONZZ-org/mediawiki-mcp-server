import type { ErrorObject } from 'ajv';
import type { SharedContext, ToolContext } from '../../../runtime/context.ts';
import {
	createContractAjv,
	createLiveContractStore,
	type LiveContractEntry,
} from './liveContractStore.ts';

/** The dataset contract version this client supports. */
export const DATASET_CONTRACT_VERSION = '1.0';

export interface DatasetStoreFieldMeta {
	store?: string;
	requiredFor?: string[];
	itemScoped?: boolean;
	generatedIfMissing?: boolean;
}

export interface DatasetStoreFieldsDocument {
	manifest_version?: string;
	table_prefix?: string;
	fields?: Record<string, DatasetStoreFieldMeta>;
	generated?: Record<string, string>;
}

export interface DatasetContractDocument {
	manifest_version: string;
	manifest_schema: Record<string, unknown>;
	envelope_schema: Record<string, unknown>;
	validation_report_schema: Record<string, unknown>;
	store_fields: DatasetStoreFieldsDocument;
}

export interface CompiledDatasetContract extends LiveContractEntry {
	readonly contract: DatasetContractDocument;
	/** The manifest_version const from the contract's manifest schema. */
	readonly manifestVersion: string;
	/** Top-level keys the manifest schema allows (strict contract). */
	readonly topLevelKeys: readonly string[];
	/** Manifest paths required for validate / apply (from store_fields). */
	readonly requiredForValidate: readonly string[];
	readonly requiredForApply: readonly string[];
	/** undefined when the manifest matches the schema; an error summary otherwise. */
	validateManifest: (manifest: unknown) => string | undefined;
	/** True when `path` is satisfied on every object that exists along it. */
	requiredFieldOk: (manifest: Record<string, unknown>, path: string) => boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * True when `path` is satisfied on every object that exists along the path.
 * `[]` segments iterate array items and are vacuously satisfied by an empty or
 * absent array (required arrays are governed by the manifest schema's own
 * `required` / `minItems` rules, validated separately).
 */
function pathSatisfied(node: unknown, parts: readonly string[]): boolean {
	if (parts.length === 0) {
		return true;
	}
	if (!isRecord(node)) {
		return false;
	}
	const part = parts[0];
	if (part === undefined) {
		return true;
	}
	const isArray = part.endsWith('[]');
	const key = isArray ? part.slice(0, -2) : part;
	const rest = parts.slice(1);
	if (isArray) {
		// An absent optional array is vacuously satisfied; required arrays are
		// governed by the manifest schema's own required / minItems rules.
		if (!(key in node)) {
			return true;
		}
		const value = node[key];
		if (!Array.isArray(value)) {
			return false;
		}
		return value.every((item) => pathSatisfied(item, rest));
	}
	if (!(key in node)) {
		return false;
	}
	const value = node[key];
	if (rest.length === 0) {
		return value !== undefined && value !== null && value !== '';
	}
	return pathSatisfied(value, rest);
}

function formatManifestErrors(errors: ErrorObject[] | null | undefined): string {
	const messages = new Set<string>();
	for (const error of errors ?? []) {
		const location =
			error.instancePath !== '' ? error.instancePath.replace(/^\//, '').replaceAll('/', '.') : '';
		const prefix = location !== '' ? `${location}: ` : '';
		if (error.keyword === 'additionalProperties') {
			const extra = (error.params as { additionalProperty?: string }).additionalProperty ?? 'field';
			messages.add(`${prefix}unknown field "${extra}"`);
		} else if (error.keyword === 'required') {
			const missing = (error.params as { missingProperty?: string }).missingProperty ?? 'field';
			messages.add(`${prefix}missing required field "${missing}"`);
		} else {
			messages.add(`${prefix}${error.message ?? 'invalid value'}`);
		}
	}
	if (messages.size === 0) {
		messages.add('the manifest is invalid');
	}
	return [...messages].join('; ');
}

function compileDatasetContract(
	wikiKey: string,
	document: DatasetContractDocument,
	hash: string,
	fetchedAt: number,
	status: 'live' | 'stale',
): CompiledDatasetContract {
	if (document.manifest_version !== DATASET_CONTRACT_VERSION) {
		throw new Error(
			`unsupported dataset contract version ${document.manifest_version} (this MCP supports ${DATASET_CONTRACT_VERSION})`,
		);
	}
	const schema = document.manifest_schema;
	if (!isRecord(schema)) {
		throw new Error('dataset contract carries no manifest_schema object');
	}
	const properties = schema.properties;
	if (!isRecord(properties)) {
		throw new Error('dataset contract manifest_schema carries no properties');
	}
	const versionProperty = properties.manifest_version;
	const manifestVersion =
		isRecord(versionProperty) && typeof versionProperty.const === 'string'
			? versionProperty.const
			: DATASET_CONTRACT_VERSION;
	const ajv = createContractAjv();
	const validate = ajv.compile(schema);
	const store = document.store_fields;
	if (!isRecord(store) || !isRecord(store.fields)) {
		throw new Error('dataset contract carries no store_fields.fields map');
	}
	const rawFields = store.fields;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shape checked above; field metadata per contract
	const fields = rawFields as Record<string, DatasetStoreFieldMeta>;
	const requiredFor = (tier: 'validate' | 'apply'): readonly string[] =>
		Object.entries(fields)
			.filter(([, meta]) => Array.isArray(meta.requiredFor) && meta.requiredFor.includes(tier))
			.map(([path]) => path);

	return {
		wikiKey,
		contract: document,
		hash,
		fetchedAt,
		lastAttempt: status === 'live' ? fetchedAt : 0,
		status,
		manifestVersion,
		topLevelKeys: Object.keys(properties),
		requiredForValidate: requiredFor('validate'),
		requiredForApply: requiredFor('apply'),
		validateManifest: (manifest: unknown): string | undefined => {
			if (validate(manifest)) {
				return undefined;
			}
			return formatManifestErrors(validate.errors);
		},
		requiredFieldOk: (manifest: Record<string, unknown>, path: string): boolean =>
			pathSatisfied(manifest, path.split('.')),
	};
}

const datasetContractStore = createLiveContractStore<
	DatasetContractDocument,
	CompiledDatasetContract
>({
	label: 'Dataset contract',
	action: 'libresciencetools-dataset-contract',
	resultKey: 'libresciencetoolsdatasetcontract',
	supportedVersion: DATASET_CONTRACT_VERSION,
	cacheSubdir: 'dataset-contracts',
	compile: compileDatasetContract,
});

export function initDatasetContractCache(): string {
	return datasetContractStore.initCache();
}

export async function ensureDatasetContract(
	ctx: ToolContext,
): Promise<{ ok: true; entry: CompiledDatasetContract } | { ok: false; message: string }> {
	return datasetContractStore.ensure(ctx);
}

export async function primeDatasetContracts(ctx: SharedContext): Promise<void> {
	return datasetContractStore.prime(ctx);
}

/** Test seam: installs a dataset contract fixture into the in-memory cache. */
export function seedDatasetContractForTests(
	wikiKey: string,
	document: DatasetContractDocument,
	status: 'live' | 'stale' = 'live',
): CompiledDatasetContract {
	return datasetContractStore.seedForTests(wikiKey, document, status);
}

/** Test seam: drops every cached dataset contract and wipes its cache directory. */
export function clearDatasetContractCacheForTests(): void {
	datasetContractStore.clearForTests();
}

/** Test/telemetry seam: the cached dataset contracts (no fetch). */
export function cachedDatasetContracts(): readonly CompiledDatasetContract[] {
	return datasetContractStore.entries();
}
