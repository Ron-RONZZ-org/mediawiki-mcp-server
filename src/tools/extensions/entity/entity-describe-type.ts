import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { resolveVocabulary } from '../../../wikis/extensions/libresciencetools/vocabulary.ts';
import {
	ensureContract,
	type FlowContract,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';

interface SourceFieldContract {
	classes: {
		classKey?: string;
		label?: string;
		classItemId?: string;
		parentClass?: string | null;
		fields?: string[];
		requiredOnCreate?: string[];
	}[];
	propertyIds: {
		instanceOf?: string;
		provenance?: Record<string, string>;
		citationMetadata?: Record<string, string>;
		sourceProperties?: Record<string, string>;
		externalIds?: Record<string, string>;
	};
}

interface ImageFactsFieldContract {
	instanceOf?: string;
	imageClasses?: Record<string, string>;
	imageProperties?: Record<string, string>;
	provenance?: {
		attributedTo?: string | null;
		source?: string | null;
		sourceUrl?: string | null;
	};
	/** label => item id (the wiki's preseeded license vocabulary) */
	licenses?: Record<string, string>;
	/** label => item id (the rights-basis combobox options) */
	rightsBasis?: Record<string, string>;
}

/**
 * Fetches the image-facts vocabulary from the wiki's own
 * action=imagefacts-fields endpoint: the image class/property ids and the
 * preseeded license label => Q-id map. Returns undefined on a wiki whose
 * LibreScienceTools predates the endpoint.
 */
async function fetchImageFacts(ctx: ToolContext): Promise<ImageFactsFieldContract | undefined> {
	const mwn = await ctx.mwn();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=imagefacts-fields response shape; trusted at this boundary
	const response = (await mwn.request({
		action: 'imagefacts-fields',
		formatversion: '2',
	})) as { imagefactsfields?: ImageFactsFieldContract };
	return response.imagefactsfields;
}

interface SpecialContentFieldContract {
	flows: {
		kind?: string;
		class?: { id: string; label?: string };
		payloadProperty?: { id: string; datatype: string };
		fields?: string[];
		requiredOnCreate?: string[];
		requiredAnyOf?: string[][];
	}[];
	example: Record<string, string>;
	propertyIds: {
		instanceOf?: string;
		payloadProperties?: Record<string, string>;
		programmingLanguage?: string;
		describes?: string | null;
		implementationOf?: string | null;
		translation?: string | null;
		note?: string | null;
		preNote?: string | null;
		provenance?: Record<string, string>;
	};
}

/**
 * Fetches the special-content field contract from the wiki's own
 * action=addspecialcontent-fields endpoint. Returns undefined when the wiki
 * did not answer it (a LibreScienceTools version too old to serve it).
 */
async function fetchSpecialContentFields(
	ctx: ToolContext,
): Promise<SpecialContentFieldContract | undefined> {
	const mwn = await ctx.mwn();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addspecialcontent-fields response shape; trusted at this boundary
	const response = (await mwn.request({
		action: 'addspecialcontent-fields',
		formatversion: '2',
	})) as {
		contentfields?: {
			kinds?: {
				kind?: string;
				classItemId?: string;
				payloadPropertyId?: string;
				fields?: string[];
				requiredOnCreate?: string[];
				requiredAnyOf?: string[][];
			}[];
			propertyIds?: SpecialContentFieldContract['propertyIds'];
		};
	};
	const fields = response.contentfields;
	if (fields?.kinds === undefined || fields.propertyIds === undefined) {
		return undefined;
	}
	return {
		flows: fields.kinds.map((k) => ({
			kind: k.kind,
			...(k.classItemId !== undefined ? { class: { id: k.classItemId, label: k.kind } } : {}),
			...(k.payloadPropertyId !== undefined
				? {
						payloadProperty: {
							id: k.payloadPropertyId,
							datatype: k.kind === 'quotation' ? 'monolingualtext' : 'string',
						},
					}
				: {}),
			fields: k.fields ?? [],
			requiredOnCreate: k.requiredOnCreate ?? [],
			...(k.requiredAnyOf !== undefined && k.requiredAnyOf.length > 0
				? { requiredAnyOf: k.requiredAnyOf }
				: {}),
		})),
		example: {
			kind: 'quotation',
			label: 'First words of the quote',
			content: 'The quotation text',
			language: 'en',
			attributedTo: 'Q94',
		},
		propertyIds: fields.propertyIds,
	};
}

/**
 * Fetches the citation-source field contract from the wiki's own
 * action=addsource-fields endpoint. Returns undefined when the wiki did not
 * answer it (a LibreScienceTools version too old to serve it).
 */
async function fetchCitationSource(ctx: ToolContext): Promise<SourceFieldContract | undefined> {
	const mwn = await ctx.mwn();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addsource-fields response shape; trusted at this boundary
	const response = (await mwn.request({
		action: 'addsource-fields',
		formatversion: '2',
	})) as { sourcefields?: SourceFieldContract };
	const fields = response.sourcefields;
	if (fields?.classes === undefined || fields.propertyIds === undefined) {
		return undefined;
	}
	return fields;
}

const CONTRACT_FLOW_KINDS = ['animation', 'lego'] as const;

const inputSchema = {
	kind: z
		.enum([
			'special-content',
			'citation-source',
			'semantic-entity',
			'image-facts',
			'animation',
			'lego',
		])
		.optional()
		.describe(
			'Narrow the report to one family: the special-content Add* forms (quotation, math, code-snippet), the citation-source AddSource classes, the semantic-entity Add* forms (person, agent, software, collective, fictional-character, other), the image-facts vocabulary (image class/property ids + the preseeded license label => Q-id map), or one of the contract-driven flows — animation (HTML animations and GeoGebra constructions share it) or lego. Omitted, all are returned.',
		),
} as const;

/** Field table of one contract-driven flow (the animation and lego add tools read it). */
interface ContractFlowSection {
	fields: { name: string; type?: string; description?: string }[];
	requiredOnCreate: string[];
	clearableFields: string[];
	example?: Record<string, string>;
}

const CONTRACT_FLOW_EXAMPLES: Record<string, Record<string, string>> = {
	animation: {
		page: 'PolymerBasics/Newman',
		content:
			'<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Newman</title>\n</head>\n<body></body>\n</html>',
		attributedTo: 'Q94',
		license: 'Q613',
		year: '2026',
	},
	lego: {
		page: 'Christmas market stall',
		manual: '<!DOCTYPE html><html><head><title>Manual</title></head><body></body></html>',
		designer: 'Q94',
		license: 'Q613',
		setNumber: '10300',
	},
};

function describeContractFlow(flowName: string, flow: FlowContract): ContractFlowSection {
	const defs = flow.$defs;
	const group = flow.kinds ?? flow.classes ?? {};
	const required = new Set<string>();
	for (const entry of Object.values(group)) {
		const create = entry.create as { required?: unknown } | undefined;
		const listed = Array.isArray(create?.required) ? create.required : [];
		for (const field of listed) {
			if (typeof field === 'string') {
				required.add(field);
			}
		}
	}
	const requiredOnCreate = [...required];
	const fields = Object.entries(defs).map(([name, schema]) => ({
		name,
		...(typeof schema.type === 'string' ? { type: schema.type } : {}),
		...(typeof schema.description === 'string' ? { description: schema.description } : {}),
	}));
	const example = CONTRACT_FLOW_EXAMPLES[flowName];
	return {
		fields,
		requiredOnCreate,
		clearableFields: flow.clearableFields ?? [],
		...(example !== undefined ? { example } : {}),
	};
}

export const entityDescribeType: Tool<typeof inputSchema> = {
	name: 'entity-describe-type',
	description:
		'Returns the field tables, resolved property IDs and a ready-to-submit example for the LibreScienceTools Add* flows, as the discovery counterpart of content-add, source-add and entity-add. Enabled only when the wiki has the LibreScienceTools extension.\n\nCall this before the add tools to see exactly which fields a kind or class exposes, which properties they are stored on (resolved on this wiki), and a JSON example of a full submission. The image-facts section returns the license label => Q-id map, so an upload can resolve a license without a fuzzy entity search.',
	inputSchema,
	annotations: {
		title: 'Describe entity type',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'describe entity type',
	target: (a) => a.kind ?? 'all',
	async handle({ kind }, ctx: ToolContext): Promise<CallToolResult> {
		const { vocabulary, missing } = await resolveVocabulary(ctx);
		const contractResult = await ensureContract(ctx);
		const fieldContract = contractResult.ok
			? {
					status: contractResult.entry.status,
					hash: contractResult.entry.hash,
					fetchedAt: new Date(contractResult.entry.fetchedAt).toISOString(),
					...(contractResult.entry.quarantinedFields.size > 0
						? {
								quarantinedFields: [...contractResult.entry.quarantinedFields.entries()].map(
									([field, reason]) => `${field}: ${reason}`,
								),
							}
						: {}),
					...(contractResult.entry.unsupportedHooks.size > 0
						? {
								unsupportedHooks: [...contractResult.entry.unsupportedHooks.entries()].map(
									([field, hook]) => `${field}: ${hook}`,
								),
							}
						: {}),
				}
			: { status: 'unknown', error: contractResult.message };

		// Both add-flow sections are served by the wiki's own fields
		// endpoints — the field contracts (SourceFieldMap, SpecialContentFieldMap)
		// have one publisher each, so discovery can never drift from the
		// add flows. The semantic-entity section is still local (Phase 3).
		const specialContent =
			kind === undefined || kind === 'special-content'
				? await fetchSpecialContentFields(ctx)
				: undefined;
		const citationSource =
			kind === undefined || kind === 'citation-source' ? await fetchCitationSource(ctx) : undefined;
		const imageFacts =
			kind === undefined || kind === 'image-facts' ? await fetchImageFacts(ctx) : undefined;
		if (kind === 'citation-source' && citationSource === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=addsource-fields — its LibreScienceTools version is too old to serve the source field contract.',
			);
		}
		if (kind === 'image-facts' && imageFacts === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=imagefacts-fields — its LibreScienceTools version is too old to serve the image-facts vocabulary.',
			);
		}
		if (kind === 'special-content' && specialContent === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=addspecialcontent-fields — its LibreScienceTools version is too old to serve the special-content field contract.',
			);
		}
		const contractFlows: Record<string, ContractFlowSection> = {};
		const wantedFlows: readonly string[] =
			kind === undefined
				? CONTRACT_FLOW_KINDS
				: (CONTRACT_FLOW_KINDS as readonly string[]).includes(kind)
					? [kind]
					: [];
		for (const flowName of wantedFlows) {
			const flow = contractResult.ok ? contractResult.entry.contract.flows[flowName] : undefined;
			if (flow !== undefined) {
				contractFlows[flowName] = describeContractFlow(flowName, flow);
			}
		}
		if (wantedFlows.length > 0 && Object.keys(contractFlows).length === 0) {
			return ctx.format.error(
				'upstream_failure',
				contractResult.ok
					? `The wiki contract carries no ${wantedFlows.join(' or ')} flow — its LibreScienceTools version may predate it.`
					: contractResult.message,
			);
		}
		const semanticEntity =
			kind === undefined || kind === 'semantic-entity'
				? await fetchSemanticEntityFields(ctx)
				: undefined;
		if (kind === 'semantic-entity' && semanticEntity === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=addsemanticentity-fields — its LibreScienceTools version is too old to serve the semantic-entity field contract.',
			);
		}
		// The property ids come from the wiki's config (via the fields
		// endpoints when they answered); the rest resolve locally.
		const sourcePropertyIds = citationSource?.propertyIds;
		const contentPropertyIds = specialContent?.propertyIds;
		const semanticPropertyIds = semanticEntity?.propertyIds;

		return ctx.format.ok({
			fieldContract,
			propertyIds: {
				instanceOf: sourcePropertyIds?.instanceOf ?? vocabulary.instanceOf,
				payloadProperties: contentPropertyIds?.payloadProperties ?? vocabulary.payloadProperties,
				programmingLanguage:
					contentPropertyIds?.programmingLanguage ?? vocabulary.programmingLanguage,
				provenance: sourcePropertyIds?.provenance ?? vocabulary.provenance,
				describes: contentPropertyIds?.describes ?? vocabulary.describes,
				implementationOf: contentPropertyIds?.implementationOf ?? vocabulary.implementationOf,
				citationMetadata: sourcePropertyIds?.citationMetadata ?? vocabulary.citationMetadata,
				sourceProperties: sourcePropertyIds?.sourceProperties ?? vocabulary.sourceProperties,
				externalIds: sourcePropertyIds?.externalIds ?? vocabulary.externalIds,
				personProperties: semanticPropertyIds?.personProperties ?? vocabulary.personProperties,
				fossProperties: semanticPropertyIds?.fossProperties ?? vocabulary.fossProperties,
				collectiveProperties:
					semanticPropertyIds?.collectiveProperties ?? vocabulary.collectiveProperties,
				fictionalCharacter:
					semanticPropertyIds?.fictionalCharacter ?? vocabulary.fictionalCharacter,
			},
			...(specialContent !== undefined ? { specialContent } : {}),
			...contractFlows,
			...(citationSource !== undefined ? { citationSource } : {}),
			...(semanticEntity !== undefined ? { semanticEntity } : {}),
			...(imageFacts !== undefined ? { imageFacts } : {}),
			...(missing.length > 0
				? {
						unresolvedVocabulary: missing,
					}
				: {}),
		});
	},
};

interface SemanticEntityFieldContract {
	kinds: {
		kind?: string;
		fields?: string[];
		requiredOnCreate?: string[];
		example?: Record<string, string>;
	}[];
	propertyIds: {
		instanceOf?: string;
		programmingLanguage?: string;
		personProperties?: Record<string, string>;
		fossProperties?: Record<string, string>;
		collectiveProperties?: Record<string, string>;
		fictionalCharacter?: Record<string, string>;
		externalIds?: Record<string, string>;
	};
}

/** The example submission per kind, shown by the discovery output. */
const SEMANTIC_EXAMPLES: Record<string, Record<string, string>> = {
	person: {
		kind: 'person',
		givenName: 'Ada',
		familyName: 'Lovelace',
		orcid: '0000-0000-0000-0000',
	},
	agent: {
		kind: 'agent',
		label: 'Example AI model',
		developer: 'Q42',
		officialWebsite: 'https://example.org/agent',
	},
	software: { kind: 'software', label: 'Example FOSS Project', license: 'Q302' },
	collective: {
		kind: 'collective',
		label: 'Example Organization',
		collectiveClass: 'non-profit-organization',
	},
	'fictional-character': {
		kind: 'fictional-character',
		givenName: 'Sherlock',
		familyName: 'Holmes',
		presentInWork: 'Q42',
	},
	other: { kind: 'other', label: 'Anything', instanceOf: 'Q163' },
};

/**
 * Fetches the semantic-entity field contract from the wiki's own
 * action=addsemanticentity-fields endpoint. Returns undefined when the wiki
 * did not answer it (a LibreScienceTools version too old to serve it).
 */
async function fetchSemanticEntityFields(
	ctx: ToolContext,
): Promise<SemanticEntityFieldContract | undefined> {
	const mwn = await ctx.mwn();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addsemanticentity-fields response shape; trusted at this boundary
	const response = (await mwn.request({
		action: 'addsemanticentity-fields',
		formatversion: '2',
	})) as {
		semanticfields?: {
			kinds?: {
				kind?: string;
				fields?: string[];
				requiredOnCreate?: string[];
			}[];
			propertyIds?: SemanticEntityFieldContract['propertyIds'];
		};
	};
	const fields = response.semanticfields;
	if (fields?.kinds === undefined || fields.propertyIds === undefined) {
		return undefined;
	}
	return {
		kinds: fields.kinds.map((k) => ({
			kind: k.kind,
			fields: k.fields ?? [],
			requiredOnCreate: k.requiredOnCreate ?? [],
			...(k.kind !== undefined && SEMANTIC_EXAMPLES[k.kind] !== undefined
				? { example: SEMANTIC_EXAMPLES[k.kind] }
				: {}),
		})),
		propertyIds: fields.propertyIds,
	};
}
