import { z, type ZodRawShape } from 'zod';
import type { ErrorObject, ValidateFunction } from 'ajv';
import type { SharedContext, ToolContext } from '../../../runtime/context.ts';
import { WIKI_ARG_DESCRIPTION } from '../../../runtime/wikiArg.ts';
import { HUMAN_FORM_ARG_DESCRIPTION } from '../../../results/humanForm.ts';
import { logger } from '../../../runtime/logger.ts';
import { errorMessage } from '../../../errors/errorMessage.ts';
import { resolveItemIdOrLabel } from './fieldValues.ts';
import {
	createContractAjv,
	createLiveContractStore,
	resolveContractCacheRoot,
	type LiveContractEntry,
} from './liveContractStore.ts';

/** The contract shape version this client compiles. */
export const CONTRACT_VERSION = 3;

export { CONTRACT_RETRY_MS, CONTRACT_TTL_MS, PRIME_RETRY_DELAYS_MS } from './liveContractStore.ts';

/** The behaviour hooks this MCP implements (the contract's closed vocabulary). */
export const HOOK_IDS = ['resolve-item-label', 'upload-access-file'] as const;
export type HookId = (typeof HOOK_IDS)[number];

/**
 * Contract fields the MCP tools deliberately do NOT expose (policy, kept on
 * the client side): the field stays in the contract and reachable via
 * extraFields, but is not advertised in the tool schema.
 */
export const EXCLUDED_FIELDS: Readonly<Record<string, readonly string[]>> = {
	'semantic-entity': ['pageKind'],
};

export interface KindEntry {
	properties: Record<string, { $ref: string }>;
	create: Record<string, unknown>;
	wikiOnly?: string[];
}

export interface FlowContract {
	$defs: Record<string, Record<string, unknown>>;
	kinds?: Record<string, KindEntry>;
	classes?: Record<string, KindEntry>;
	hooks?: Record<string, string>;
	clearableFields?: string[];
}

export interface ContractDocument {
	version: number;
	generator?: string;
	flows: Record<string, FlowContract>;
}

interface CompiledCreate {
	schema: Record<string, unknown>;
	validate: ValidateFunction;
}

export interface CompiledContract extends LiveContractEntry {
	readonly contract: ContractDocument;
	/** `${flow}/${field}` → why the field schema was quarantined (never a silent downgrade). */
	readonly quarantinedFields: Map<string, string>;
	/** `${flow}/${field}` → the unsupported hook id declared by the contract. */
	readonly unsupportedHooks: Map<string, string>;
	/** `${flow}/${kind}` → the compiled create-time rule schema. */
	readonly createValidators: Map<string, CompiledCreate>;
}

function flowGroup(flow: FlowContract): Record<string, KindEntry> {
	return flow.kinds ?? flow.classes ?? {};
}

function compileContract(
	wikiKey: string,
	document: ContractDocument,
	hash: string,
	fetchedAt: number,
	status: 'live' | 'stale',
): CompiledContract {
	if (document.version !== CONTRACT_VERSION) {
		throw new Error(
			`unsupported field contract version ${String(document.version)} (this MCP supports ${CONTRACT_VERSION})`,
		);
	}
	if (typeof document.flows !== 'object' || document.flows === null) {
		throw new Error('field contract carries no flows object');
	}
	const quarantinedFields = new Map<string, string>();
	const unsupportedHooks = new Map<string, string>();
	const createValidators = new Map<string, CompiledCreate>();

	for (const [flowName, flow] of Object.entries(document.flows)) {
		const ajv = createContractAjv();
		if (typeof flow.$defs !== 'object' || flow.$defs === null) {
			throw new Error(`field contract flow "${flowName}" carries no $defs`);
		}
		for (const [field, schema] of Object.entries(flow.$defs)) {
			try {
				ajv.compile(schema);
			} catch (error) {
				const reason = errorMessage(error);
				quarantinedFields.set(`${flowName}/${field}`, reason);
				logger.warning('Field schema quarantined (not compiled by this MCP)', {
					wiki: wikiKey,
					flow: flowName,
					field,
					error: reason,
				});
			}
		}
		for (const [field, hookId] of Object.entries(flow.hooks ?? {})) {
			if (!(field in flow.$defs)) {
				logger.warning('Ignoring hook for an unknown field', {
					wiki: wikiKey,
					flow: flowName,
					field,
				});
				continue;
			}
			if (!(HOOK_IDS as readonly string[]).includes(hookId)) {
				unsupportedHooks.set(`${flowName}/${field}`, hookId);
				logger.warning('Unsupported behaviour hook; field forwarded unchanged', {
					wiki: wikiKey,
					flow: flowName,
					field,
					hook: hookId,
				});
			}
		}

		const cleanDefs: Record<string, unknown> = {};
		for (const [field, schema] of Object.entries(flow.$defs)) {
			if (!quarantinedFields.has(`${flowName}/${field}`)) {
				cleanDefs[field] = schema;
			}
		}
		for (const [kind, entry] of Object.entries(flowGroup(flow))) {
			if (typeof entry !== 'object' || entry === null) {
				continue;
			}
			const properties: Record<string, { $ref: string }> = {};
			for (const [field, ref] of Object.entries(entry.properties ?? {})) {
				if (!quarantinedFields.has(`${flowName}/${field}`)) {
					properties[field] = ref;
				}
			}
			const schema: Record<string, unknown> = {
				$defs: cleanDefs,
				type: 'object',
				properties,
				...(typeof entry.create === 'object' && entry.create !== null ? entry.create : {}),
			};
			try {
				const validate = ajv.compile(schema);
				createValidators.set(`${flowName}/${kind}`, { schema, validate });
			} catch (error) {
				logger.error('Create rule schema failed to compile; create pre-check disabled', {
					wiki: wikiKey,
					flow: flowName,
					kind,
					error: errorMessage(error),
				});
			}
		}
	}

	return {
		wikiKey,
		contract: document,
		hash,
		fetchedAt,
		lastAttempt: status === 'live' ? fetchedAt : 0,
		status,
		quarantinedFields,
		unsupportedHooks,
		createValidators,
	};
}

const fieldContractStore = createLiveContractStore<ContractDocument, CompiledContract>({
	label: 'Field contract',
	action: 'libresciencetools-contract',
	resultKey: 'libresciencetoolscontract',
	supportedVersion: CONTRACT_VERSION,
	compile: compileContract,
});

export function resolveContractCacheDir(): string {
	return resolveContractCacheRoot();
}

export function initFieldContractCache(): string {
	return fieldContractStore.initCache();
}

export type ContractResult = { ok: true; entry: CompiledContract } | { ok: false; message: string };

export async function ensureContract(ctx: ToolContext): Promise<ContractResult> {
	return fieldContractStore.ensure(ctx);
}

export async function primeFieldContracts(ctx: SharedContext): Promise<void> {
	return fieldContractStore.prime(ctx);
}

/** Test seam: installs a contract fixture into the in-memory cache. */
export function seedContractForTests(
	wikiKey: string,
	document: ContractDocument,
	status: 'live' | 'stale' = 'live',
): CompiledContract {
	return fieldContractStore.seedForTests(wikiKey, document, status);
}

/** Test seam: drops every cached contract and wipes the cache dir (callers re-seed). */
export function clearContractCacheForTests(): void {
	fieldContractStore.clearForTests();
}

/** Test/telemetry seam: the cached contracts (no fetch). */
export function cachedContracts(): readonly CompiledContract[] {
	return fieldContractStore.entries();
}

/** The field names a flow's contract exposes on this wiki (policy + quarantine applied). */
export function flowFieldNames(entry: CompiledContract, flowName: string): string[] {
	const flow = entry.contract.flows[flowName];
	if (flow === undefined) {
		return [];
	}
	const excluded = new Set(EXCLUDED_FIELDS[flowName] ?? []);
	return Object.keys(flow.$defs).filter(
		(field) => !excluded.has(field) && !entry.quarantinedFields.has(`${flowName}/${field}`),
	);
}

/** The clearable field list of a flow, when the contract declares one. */
export function clearableFields(entry: CompiledContract, flowName: string): string[] {
	return entry.contract.flows[flowName]?.clearableFields ?? [];
}

/** The hook id declared for a field, when it is one this MCP implements. */
export function hookFor(
	entry: CompiledContract,
	flowName: string,
	field: string,
): HookId | undefined {
	const key = `${flowName}/${field}`;
	if (entry.unsupportedHooks.has(key)) {
		return undefined;
	}
	const hook = entry.contract.flows[flowName]?.hooks?.[field];
	return hook !== undefined && (HOOK_IDS as readonly string[]).includes(hook)
		? (hook as HookId)
		: undefined;
}

/**
 * Builds the merged JSON Schema for an add tool: the static core arguments
 * (zod, converted once with z.toJSONSchema), the wiki contract's fields as
 * `$ref`s into the flow `$defs` (union across cached wikis), the `extraFields`
 * passthrough, the `wiki` routing argument, and `additionalProperties: false`.
 */
export function buildAddToolJsonSchema(
	flowName: string,
	coreShape: ZodRawShape,
	options: {
		kindField?: 'kind' | 'classKey';
		clearField?: boolean;
		wikiScoped?: boolean;
	} = {},
): Record<string, unknown> {
	const coreJson = z.toJSONSchema(z.object(coreShape), {
		target: 'draft-2020-12',
		unrepresentable: 'throw',
	}) as Record<string, unknown> & {
		properties?: Record<string, Record<string, unknown>>;
		required?: string[];
		$defs?: Record<string, unknown>;
	};
	const defs: Record<string, unknown> = { ...(coreJson.$defs ?? {}) };
	const fieldProps: Record<string, unknown> = {};
	const excluded = new Set(EXCLUDED_FIELDS[flowName] ?? []);
	const kinds = new Set<string>();
	const clearable = new Set<string>();
	// Which kinds expose each merged field: a field name shared by several
	// kinds (label, alias, year, …) is one $defs entry in the tool schema, and
	// the kinds list in its description is the only per-kind signal a caller
	// gets before the wiki rejects a field the kind does not accept.
	const fieldKinds = new Map<string, Set<string>>();

	for (const entry of fieldContractStore.entries()) {
		const flow = entry.contract.flows[flowName];
		if (flow === undefined) {
			continue;
		}
		for (const [field, schema] of Object.entries(flow.$defs)) {
			if (excluded.has(field) || entry.quarantinedFields.has(`${flowName}/${field}`)) {
				continue;
			}
			if (Object.hasOwn(defs, field)) {
				continue;
			}
			defs[field] = schema;
			fieldProps[field] = { $ref: `#/$defs/${field}` };
		}
		for (const [kind, kindEntry] of Object.entries(flowGroup(flow))) {
			kinds.add(kind);
			for (const field of Object.keys(kindEntry.properties ?? {})) {
				if (excluded.has(field) || fieldProps[field] === undefined) {
					continue;
				}
				let seen = fieldKinds.get(field);
				if (seen === undefined) {
					seen = new Set<string>();
					fieldKinds.set(field, seen);
				}
				seen.add(kind);
			}
		}
		for (const field of flow.clearableFields ?? []) {
			clearable.add(field);
		}
	}

	for (const [field, kindSet] of fieldKinds) {
		if (kindSet.size === 0) {
			continue;
		}
		const schema = defs[field];
		if (typeof schema !== 'object' || schema === null) {
			continue;
		}
		const description = (schema as { description?: unknown }).description;
		const kindsNote = `kinds: ${[...kindSet].sort().join(', ')}`;
		defs[field] = {
			...(schema as Record<string, unknown>),
			description:
				typeof description === 'string' && description !== ''
					? `${description} (${kindsNote})`
					: kindsNote,
		};
	}

	const properties: Record<string, unknown> = {
		...(coreJson.properties ?? {}),
		...fieldProps,
		extraFields: {
			type: 'object',
			additionalProperties: { type: 'string' },
			description:
				'Additional field name → value pairs for fields the wiki advertises (see entity-describe-type) that this tool schema does not yet list. Forwarded verbatim to the wiki, which validates them.',
		},
	};
	if (options.kindField !== undefined) {
		const existing = properties[options.kindField] ?? { type: 'string' };
		properties[options.kindField] = {
			...existing,
			...(kinds.size > 0 ? { enum: [...kinds] } : {}),
		};
	}
	if (options.clearField === true) {
		const existing = properties.clear as { items?: Record<string, unknown> } | undefined;
		properties.clear = {
			...(existing ?? { type: 'array', items: { type: 'string' } }),
			...(clearable.size > 0 ? { items: { type: 'string', enum: [...clearable] } } : {}),
		};
	}
	if (options.wikiScoped !== false) {
		properties.wiki = { type: 'string', description: WIKI_ARG_DESCRIPTION };
		properties.humanForm = { type: 'boolean', description: HUMAN_FORM_ARG_DESCRIPTION };
	}

	const schema: Record<string, unknown> = {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		type: 'object',
		properties,
		additionalProperties: false,
	};
	if (Array.isArray(coreJson.required) && coreJson.required.length > 0) {
		schema.required = coreJson.required;
	}
	if (Object.keys(defs).length > 0) {
		schema.$defs = defs;
	}
	return schema;
}

function describeAnyOf(rule: unknown): string | undefined {
	if (!Array.isArray(rule)) {
		return undefined;
	}
	const branches = rule
		.map((branch) => {
			if (typeof branch !== 'object' || branch === null) {
				return undefined;
			}
			const required = (branch as { required?: unknown }).required;
			if (Array.isArray(required) && required.every((v) => typeof v === 'string')) {
				return required.join(' and ');
			}
			return undefined;
		})
		.filter((branch): branch is string => branch !== undefined);
	return branches.length > 0 ? `one of: ${branches.join(' or ')} is required` : undefined;
}

function describeIfThen(ruleIf: unknown, ruleThen: unknown): string | undefined {
	if (
		typeof ruleIf !== 'object' ||
		ruleIf === null ||
		typeof ruleThen !== 'object' ||
		ruleThen === null
	) {
		return undefined;
	}
	const ifRule = ruleIf as {
		required?: unknown;
		properties?: Record<string, { const?: unknown }>;
	};
	const thenRule = ruleThen as { required?: unknown };
	const thenFields = Array.isArray(thenRule.required)
		? thenRule.required.filter((v): v is string => typeof v === 'string')
		: [];
	if (thenFields.length === 0) {
		return undefined;
	}
	const conditions = Object.entries(ifRule.properties ?? {})
		.filter(([, cond]) => typeof cond === 'object' && cond !== null && 'const' in cond)
		.map(([field, cond]) => `${field} is ${JSON.stringify(cond.const)}`);
	const condition = conditions.length > 0 ? conditions.join(' and ') : 'the condition holds';
	return `when ${condition}, ${thenFields.join(' and ')} is required`;
}

function formatCreateErrors(
	schema: Record<string, unknown>,
	errors: ErrorObject[] | null | undefined,
): string {
	const messages = new Set<string>();
	for (const error of errors ?? []) {
		const location =
			error.instancePath !== ''
				? `${error.instancePath.replace(/^\//, '').replaceAll('/', '.')}: `
				: '';
		if (error.keyword === 'required') {
			const missing = (error.params as { missingProperty?: string }).missingProperty ?? 'field';
			messages.add(`${location}missing required field "${missing}"`);
		} else if (error.keyword === 'anyOf') {
			messages.add(
				describeAnyOf(schema.anyOf) ?? 'one of the alternative field groups is required',
			);
		} else if (error.keyword === 'if' || error.keyword === 'then') {
			messages.add(describeIfThen(schema.if, schema.then) ?? 'a conditional field is required');
		} else {
			messages.add(`${location}${error.message ?? 'invalid value'}`);
		}
	}
	if (messages.size === 0) {
		messages.add('the create payload is invalid');
	}
	return [...messages].join('; ');
}

/**
 * Create-time pre-check from the contract's `create` JSON Schema rules.
 * Returns a human message when the provided fields violate the rule, or
 * undefined when valid / no rule exists for the kind.
 */
export function validateCreateFields(
	entry: CompiledContract,
	flowName: string,
	kind: string,
	record: Record<string, unknown>,
): string | undefined {
	const compiled = entry.createValidators.get(`${flowName}/${kind}`);
	if (compiled === undefined) {
		return undefined;
	}
	const flow = entry.contract.flows[flowName];
	const excluded = new Set(EXCLUDED_FIELDS[flowName] ?? []);
	const data: Record<string, unknown> = {};
	for (const field of Object.keys(flow.$defs)) {
		if (excluded.has(field)) {
			continue;
		}
		const value = record[field];
		if (value !== undefined && value !== '') {
			data[field] = value;
		}
	}
	if (
		record.extraFields !== undefined &&
		typeof record.extraFields === 'object' &&
		record.extraFields !== null
	) {
		for (const [field, value] of Object.entries(record.extraFields as Record<string, unknown>)) {
			if (!Object.hasOwn(data, field)) {
				data[field] = value;
			}
		}
	}
	if (compiled.validate(data)) {
		return undefined;
	}
	return (
		`Cannot create ${kind}: ${formatCreateErrors(compiled.schema, compiled.validate.errors)}. ` +
		'Call entity-describe-type for the field table; a field not listed in the tool schema can be passed through extraFields.'
	);
}

/** Validates an update tool's `clear` list against the contract's clearableFields. */
export function validateClearField(
	entry: CompiledContract,
	flowName: string,
	clear: unknown,
): string | undefined {
	if (clear === undefined) {
		return undefined;
	}
	if (!Array.isArray(clear) || !clear.every((value) => typeof value === 'string')) {
		return 'clear must be an array of field names';
	}
	const allowed = new Set(clearableFields(entry, flowName));
	const invalid = clear.filter((field) => !allowed.has(field));
	if (invalid.length > 0) {
		return `clear names field(s) that cannot be cleared: ${invalid.join(', ')}. Clearable fields: ${[...allowed].join(', ')}.`;
	}
	return undefined;
}

class HookError extends Error {}

export interface PreparedFields {
	params: Record<string, string>;
	upload?: { field: string; value: unknown };
}

export type PrepareResult = { ok: true; prepared: PreparedFields } | { ok: false; message: string };

/**
 * Turns validated call arguments into wiki API params: contract fields are
 * forwarded as strings (objects/arrays JSON-encoded), the behaviour hooks run
 * (`resolve-item-label` resolves a label to its Q-id; `upload-access-file`
 * is stashed for the caller's upload pipeline), and `extraFields` entries are
 * forwarded (with hooks applied where the field is a known hooked field).
 */
export async function prepareContractFields(
	ctx: ToolContext,
	entry: CompiledContract,
	flowName: string,
	record: Record<string, unknown>,
	options: { controlFields: readonly string[] },
): Promise<PrepareResult> {
	const params: Record<string, string> = {};
	let upload: PreparedFields['upload'];
	const control = new Set([...options.controlFields, 'wiki', 'extraFields']);
	const assigned = new Set<string>();

	const assign = async (field: string, value: unknown): Promise<void> => {
		const hook = hookFor(entry, flowName, field);
		if (hook === 'resolve-item-label') {
			if (typeof value !== 'string') {
				throw new HookError(`${field} must be a string (an item ID or an English label)`);
			}
			const resolved = await resolveItemIdOrLabel(ctx, value);
			if (resolved === undefined) {
				throw new HookError(
					`${field} "${value}" is neither an item ID nor an English label of an existing item.`,
				);
			}
			params[field] = resolved;
			assigned.add(field);
			return;
		}
		if (hook === 'upload-access-file') {
			upload = { field, value };
			assigned.add(field);
			return;
		}
		if (typeof value === 'string') {
			params[field] = value;
		} else if (typeof value === 'boolean' || typeof value === 'number') {
			params[field] = String(value);
		} else {
			params[field] = JSON.stringify(value);
		}
		assigned.add(field);
	};

	try {
		for (const [field, value] of Object.entries(record)) {
			if (control.has(field) || value === undefined || value === '') {
				continue;
			}
			await assign(field, value);
		}
		const extra = record.extraFields;
		if (extra !== undefined && typeof extra === 'object' && extra !== null) {
			for (const [field, value] of Object.entries(extra as Record<string, unknown>)) {
				if (assigned.has(field) || value === undefined || value === '') {
					continue;
				}
				if (hookFor(entry, flowName, field) === 'upload-access-file') {
					throw new HookError(
						`${field} is an object field; pass it as the top-level ${field} argument, not through extraFields.`,
					);
				}
				await assign(field, value);
			}
		}
	} catch (error) {
		if (error instanceof HookError) {
			return { ok: false, message: error.message };
		}
		throw error;
	}
	return { ok: true, prepared: { params, ...(upload !== undefined ? { upload } : {}) } };
}
