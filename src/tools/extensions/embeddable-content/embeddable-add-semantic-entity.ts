import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { ITEM_ID, argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateCreateFields,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';
import {
	collisionHitOf,
	collisionHitResult,
	duplicateHitOf,
	duplicateHitResult,
	unresolvedWriteResult,
} from '../../../wikis/extensions/libresciencetools/addFlowOutcome.ts';

// The kind's fields are NOT declared here: the tool's JSON Schema is built
// from the wiki's live field contract (action=embeddable-contract), so a field
// or kind added on the wiki appears without an MCP release. Only the static
// control arguments live in the zod core shape below.

const inputSchema = {
	kind: z
		.string()
		.min(1)
		.describe(
			'The kind of semantic entity: person, agent (an AI model, chatbot or other non-human, non-fictional agentic personality), software (a free/open-source software item), collective (an organization or group), fictional-character, or other (any class — the catch-all that takes instanceOf).',
		),
	memberNames: z
		.string()
		.max(2000)
		.optional()
		.describe(
			'Paste the group member list as one string (kind=collective + group of humans). Without memberDecisions the call returns the batch resolution and writes nothing; with decisions it creates/reuses/updates the Persons and the group in one write.',
		),
	memberNameFormat: z
		.enum(['auto', 'comma', 'semicolon', 'single'])
		.optional()
		.describe('How to parse memberNames. Default auto.'),
	memberDecisions: z
		.array(
			z.object({
				index: z.number().int().min(0),
				action: z.enum(['reuse', 'create', 'update', 'skip']),
				qid: z.string().regex(ITEM_ID, 'An item ID, such as Q42').optional(),
				person: z.record(z.string(), z.unknown()).optional(),
			}),
		)
		.optional()
		.describe(
			'Explicit per-name member decisions (same shape as authorDecisions). Without them the call returns memberConfirmationRequired and writes nothing.',
		),
	memberDetails: z
		.record(z.string(), z.record(z.string(), z.unknown()))
		.optional()
		.describe('Member Person fields keyed by index or original name; merged into memberDecisions.'),
	memberUpdateExisting: z
		.boolean()
		.optional()
		.describe('Also update the supplied details on reused existing member Persons.'),
	qid: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q42')
		.optional()
		.describe(
			'Set to update an existing item instead of creating one. Statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed.',
		),
	confirmDuplicate: z
		.boolean()
		.optional()
		.describe(
			"Set true to create the item anyway when the wiki's duplication guard flags an existing item (the same authority id or URL, or a highly similar class-filtered label) as a duplicate of the record. The create is otherwise refused and the existing item returned instead. Forces the create; can produce a second item for the same entity.",
		),
	collisionAction: z
		.enum(['reuse', 'delete', 'duplicate'])
		.optional()
		.describe(
			'Resolve an exact-label collision (an item with this label already exists and its sitelink points at another page). reuse applies this record to the existing item and moves its sitelink to the new page; delete deletes the existing item first (needs the delete right); duplicate creates a new item with the next free " (2)", " (3)", … label suffix.',
		),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = [
	'kind',
	'memberNames',
	'memberNameFormat',
	'memberDecisions',
	'memberDetails',
	'memberUpdateExisting',
	'qid',
	'confirmDuplicate',
	'collisionAction',
	'comment',
] as const;

export const embeddableAddSemanticEntity: Tool<typeof inputSchema> = {
	name: 'embeddable-add-semantic-entity',
	description:
		"Creates or updates a person, agent, software (FOSS), collective, fictional-character or other-class item on a wiki with the EmbeddableContent extension, mirroring the Special:AddPerson / AddSoftware / AddCollective / AddFictionalCharacter forms, and returns the item ID and latest revision. Requires the edit right.\n\nThe item is created by the wiki's own semantic-entity service (action=addsemanticentity): each kind carries its form's fields as statements — person given/family name as the label plus birth/death dates and places, ORCID/VIAF/ISNI/Wikidata/OpenAlex author IDs and official website; agent label plus description, aliases, developer/website and Wikidata ID (the fixed `agent` class and Agent: page); software label plus developer/license/operating-system/user-interface/has-use item IDs, programming language, website/repository/documentation URLs; collective label plus the collectiveClass (default organization), parent organization, group-of-humans members and official website (a group-of-humans label may be omitted and is auto-generated from the members, with et al. on overflow); fictional-character given/family name as the label \"{given} {family} (fictional character)\" with present-in-work items and an auto-generated description; kind=other is the catch-all with instanceOf. The classic Person:/Agent:/Collective:/FOSS: page + sitelink are created like the forms. Portraits and logos (image uploads) are not written by this tool, and kind=other takes no raw statements — use wikibase-edit-entity for raw statement JSON. A create that matches an existing item (the same authority id or URL, or a highly similar class-filtered label) is refused by the wiki's duplication guard, which returns the existing item instead of creating — update that item instead, or set confirmDuplicate to force the create. A create whose label exactly matches an item whose sitelink points at another page returns a collision instead: choose collisionAction=reuse|delete|duplicate. When the wiki's response is lost and no item comes back, the tool checks whether an item with the expected label exists and reports the outcome before you retry.\n\nGroup-of-humans members: pass memberNames without memberDecisions to get the batch resolution (memberConfirmationRequired=1, nothing written), then call again with memberDecisions (and optional memberDetails) to create/reuse/update the Persons and the group in one write. The final members can also be supplied directly as members Q-ids. A group with members is expanded to those Persons when used as a Source author.\n\nResolve entity IDs with wikibase-search-entities first; a programming language accepts a label and is resolved. Set qid to update an existing item instead: statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed. For the field tables, property IDs and examples, call embeddable-describe-entity-type first.",
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('semantic-entity', inputSchema, { kindField: 'kind' }),
	annotations: {
		title: 'Add semantic entity',
		readOnlyHint: false,
		// Update mode replaces managed statements, so the tool can overwrite.
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'add semantic entity',
	target: (a) => a.qid ?? argString(a, 'label') ?? a.kind,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const record = args as unknown as Record<string, unknown>;
		const kind = typeof record.kind === 'string' ? record.kind : '';

		if (args.qid === undefined) {
			const missing = validateCreateFields(entry, 'semantic-entity', kind, record);
			if (missing !== undefined) {
				return ctx.format.invalidInput(missing);
			}
		}

		// Contract fields are forwarded verbatim (the wiki validates); the
		// contract's resolve-item-label hook resolves programmingLanguage (an
		// item ID or an English label) to its Q-id before the call.
		const prepared = await prepareContractFields(ctx, entry, 'semantic-entity', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const params: Record<string, string> = {
			action: 'addsemanticentity',
			kind,
			...prepared.prepared.params,
		};
		if (args.qid !== undefined) {
			params.qid = args.qid.toUpperCase();
		}
		if (args.memberNames !== undefined && args.memberNames !== '') {
			params.memberNames = args.memberNames;
		}
		if (args.memberNameFormat !== undefined) {
			params.memberNameFormat = args.memberNameFormat;
		}
		if (args.memberDecisions !== undefined) {
			params.memberDecisions = JSON.stringify(args.memberDecisions);
		}
		if (args.memberDetails !== undefined) {
			params.memberDetails = JSON.stringify(args.memberDetails);
		}
		if (args.memberUpdateExisting === true) {
			params.memberUpdateExisting = '1';
		}
		if (args.confirmDuplicate === true) {
			params.confirmDuplicate = '1';
		}
		if (args.collisionAction !== undefined) {
			params.collisionAction = args.collisionAction;
		}
		if (args.comment !== undefined && args.comment !== '') {
			params.summary = args.comment;
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addsemanticentity response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			semantic?: {
				entityId?: string;
				entityType?: string;
				latestRevisionId?: number;
				created?: boolean | string;
				updated?: boolean | string;
				pageTitle?: string;
				duplicate?: boolean | string;
				duplicateOf?: string;
				duplicateLabel?: string;
				match?: string;
				collision?: boolean | string;
				collisionOf?: string;
				collisionLabel?: string;
				currentSitelink?: string | null;
				targetTitle?: string | null;
				memberConfirmationRequired?: boolean | string;
				memberResolution?: unknown;
				memberWarnings?: unknown[];
				members?: {
					ids?: string[];
					created?: string[];
					reused?: string[];
					updated?: string[];
					warnings?: string[];
				};
			};
		};

		const semantic = response?.semantic;
		if (semantic?.entityId === undefined) {
			if (
				semantic?.memberConfirmationRequired === true ||
				semantic?.memberConfirmationRequired === '1'
			) {
				return ctx.format.ok({
					memberConfirmationRequired: true,
					memberResolution: semantic.memberResolution,
					memberWarnings: semantic.memberWarnings,
				});
			}
			// The wiki answered without creating: a duplication-guard refusal
			// names the existing item; anything else is a lost response whose
			// outcome is checked before the caller is told to retry.
			const duplicate = duplicateHitOf(semantic);
			if (duplicate !== undefined) {
				return duplicateHitResult(ctx, duplicate);
			}
			const collision = collisionHitOf(semantic);
			if (collision !== undefined) {
				return collisionHitResult(ctx, collision);
			}
			return unresolvedWriteResult(ctx, {
				noun: 'semantic entity',
				mode: args.qid === undefined ? 'create' : 'update',
				label: createLabelPrefix(args),
				qid: args.qid?.toUpperCase(),
			});
		}
		return ctx.format.ok({
			entityId: semantic.entityId,
			entityType: semantic.entityType,
			latestRevisionId: semantic.latestRevisionId,
			...(semantic.created === true || semantic.created === '1' ? { created: true } : {}),
			...(semantic.updated === true || semantic.updated === '1' ? { updated: true } : {}),
			...(typeof semantic.pageTitle === 'string' ? { pageTitle: semantic.pageTitle } : {}),
			...(semantic.members !== undefined ? { members: semantic.members } : {}),
		});
	},
};

/**
 * The label text the create would store, as far as this client can predict
 * it: the label argument for the label-driven kinds, the derived
 * given/family name for person and fictional-character. The fictional-
 * character label continues with " (fictional character)", which the prefix
 * match covers.
 */
function createLabelPrefix(args: {
	kind: string;
	label?: string;
	givenName?: string;
	familyName?: string;
}): string | undefined {
	if (args.kind === 'person' || args.kind === 'fictional-character') {
		const name = [args.givenName, args.familyName]
			.filter((part) => part !== undefined && part !== '')
			.join(' ');
		return name === '' ? undefined : name;
	}
	return args.label;
}
