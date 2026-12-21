import { z, type ZodTypeAny } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { ITEM_ID, DAY_DATE, resolveItemIdOrLabel } from './embeddableWrite.ts';
import {
	collisionHitOf,
	collisionHitResult,
	duplicateHitOf,
	duplicateHitResult,
	unresolvedWriteResult,
} from './embeddableAddOutcome.ts';
import {
	SEMANTIC_ENTITY_FIELD_NAMES,
	SEMANTIC_ENTITY_KINDS,
	type SemanticEntityField,
	type SemanticEntityKind,
} from './generated/fieldContract.ts';

// The kind's field set is generated from the wiki's canonical contract
// (generated/fieldContract.ts); `satisfies` forces this validator table to
// cover every contract field exactly — a field added on the wiki and
// re-emitted fails compilation here until it is exposed or explicitly
// excluded in scripts/gen-embeddable-contract.cjs.
const FIELD_VALIDATORS = {
	label: z
		.string()
		.min(1)
		.max(250)
		.optional()
		.describe(
			'The item label. Required for software, collective, agent and other when creating; for person and fictional-character the label is built from givenName/familyName instead. On update it replaces the label.',
		),
	description: z
		.string()
		.max(2000)
		.optional()
		.describe("A short description; becomes the item's English description."),
	labelLanguage: z
		.string()
		.regex(/^[a-z]{2,8}(?:-[a-z0-9]{2,8})*$/i, 'A BCP-47 language code, such as en or fr')
		.optional()
		.describe(
			'The language the item label and description are stored in (default en). Some entities have no English name — pick the language of the name you enter.',
		),
	givenName: z
		.string()
		.optional()
		.describe('The given (first) name (person, fictional-character).'),
	familyName: z
		.string()
		.optional()
		.describe('The family (last) name (person, fictional-character).'),
	dateOfBirth: z
		.string()
		.regex(DAY_DATE, 'A calendar date in YYYY-MM-DD form')
		.optional()
		.describe('Date of birth at day precision (person).'),
	placeOfBirth: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q42')
		.optional()
		.describe('Place of birth as an item ID (person).'),
	dateOfDeath: z
		.string()
		.regex(DAY_DATE, 'A calendar date in YYYY-MM-DD form')
		.optional()
		.describe('Date of death at day precision (person).'),
	placeOfDeath: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q42')
		.optional()
		.describe('Place of death as an item ID (person).'),
	orcid: z.string().optional().describe('ORCID iD (person).'),
	viafId: z.string().optional().describe('VIAF ID (person).'),
	isni: z.string().optional().describe('ISNI (person).'),
	wikidataId: z
		.string()
		.optional()
		.describe('The corresponding Wikidata entity ID, e.g. Q5, stored as a Wikidata ID statement.'),
	openalexAuthorId: z.string().optional().describe('OpenAlex author ID, stored bare (person).'),
	officialWebsite: z
		.string()
		.optional()
		.describe('The official website as an http(s) URL (person, software, collective, agent).'),
	affiliatedWith: z
		.string()
		.optional()
		.describe(
			'Comma/semicolon-separated item IDs of the collectives/organizations this person is affiliated with (person only). One statement per id.',
		),
	developer: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs of the developers (software).'),
	license: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs of the licenses (software).'),
	programmingLanguage: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Programming language (software), as an item ID (Q57) or an English label resolved against the wiki\'s items (e.g. "Python").',
		),
	operatingSystem: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs of the operating systems (software).'),
	userInterface: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs of the user interfaces (software).'),
	hasUse: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs of the uses (software).'),
	sourceCodeRepository: z
		.string()
		.optional()
		.describe('The source code repository as an http(s) URL (software).'),
	documentationUrl: z
		.string()
		.optional()
		.describe('The documentation as an http(s) URL (software).'),
	collectiveClass: z
		.string()
		.min(1)
		.optional()
		.describe(
			"The collective's class (collective): one of the AddCollective picker presets (organization, group-of-humans, private-company, public-company, non-profit-organization, governmental-agency, music-band, educational-institution, research-institute, political-party, trade-union, religious-organization, sports-team) or any item ID. Defaults to organization.",
		),
	parentOrganization: z
		.string()
		.optional()
		.describe(
			'One or more parent organizations this collective is a subsidiary or subdivision of, comma-separated (each an organization item).',
		),
	alias: z
		.string()
		.optional()
		.describe(
			'Comma/semicolon-separated alternative names (fictional-character, agent), written as item aliases. A blank field keeps the stored aliases on update.',
		),
	members: z
		.string()
		.optional()
		.describe(
			'Comma/semicolon-separated Person item IDs; the individual members of a group-of-humans collective. A blank/omitted field keeps the existing members on update; an empty string removes them. A group with members is expanded to those Persons when used as a Source author.',
		),
	presentInWork: z
		.string()
		.optional()
		.describe(
			'Comma/semicolon-separated item IDs of the works the character appears in (fictional-character). The description auto-generates from their labels when left blank.',
		),
	designer: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated designer item IDs (lego-set).'),
	pieces: z
		.string()
		.optional()
		.describe('Number of pieces (lego-set), a non-negative whole number as text.'),
	brickSystem: z.string().optional().describe('Brick/construction system text (lego-set).'),
	intendedAge: z
		.string()
		.optional()
		.describe('Intended age for building the set, e.g. "8+" (lego-set).'),
	setNumber: z.string().optional().describe('The set number, e.g. "10300" (lego-set).'),
	modelFile: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q42')
		.optional()
		.describe('The model File item ID (lego-set).'),
	designPackage: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q42')
		.optional()
		.describe('The design-package (ZIP) File item ID (lego-set).'),
	image: z.string().optional().describe('Image URL (lego-set render).'),
	licenseInfo: z
		.string()
		.max(250)
		.optional()
		.describe('Additional licence information (lego-set).'),
	year: z
		.string()
		.regex(/^(\d{4})?$/, 'A four-digit year, e.g. 2026')
		.optional()
		.describe('The year, stored as a year-precision date (lego-set).'),
	sourceUrl: z.string().optional().describe('Source page URL (lego-set).'),
	instanceOf: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q163')
		.optional()
		.describe(
			'The class item for kind=other, e.g. Q163 for a software item. Required when creating with other.',
		),
} satisfies Record<SemanticEntityField, ZodTypeAny>;

const inputSchema = {
	kind: z
		.enum(SEMANTIC_ENTITY_KINDS)
		.describe(
			'The kind of semantic entity: person, agent (an AI model, chatbot or other non-human, non-fictional agentic personality), software (a free/open-source software item), collective (an organization or group), fictional-character, or other (any class — the catch-all that takes instanceOf).',
		),
	...FIELD_VALIDATORS,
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

export const embeddableAddSemanticEntity: Tool<typeof inputSchema> = {
	name: 'embeddable-add-semantic-entity',
	description:
		"Creates or updates a person, agent, software (FOSS), collective, fictional-character or other-class item on a wiki with the EmbeddableContent extension, mirroring the Special:AddPerson / AddSoftware / AddCollective / AddFictionalCharacter forms, and returns the item ID and latest revision. Requires the edit right.\n\nThe item is created by the wiki's own semantic-entity service (action=addsemanticentity): each kind carries its form's fields as statements — person given/family name as the label plus birth/death dates and places, ORCID/VIAF/ISNI/Wikidata/OpenAlex author IDs and official website; agent label plus description, aliases, developer/website and Wikidata ID (the fixed `agent` class and Agent: page); software label plus developer/license/operating-system/user-interface/has-use item IDs, programming language, website/repository/documentation URLs; collective label plus the collectiveClass (default organization), parent organization, group-of-humans members and official website (a group-of-humans label may be omitted and is auto-generated from the members, with et al. on overflow); fictional-character given/family name as the label \"{given} {family} (fictional character)\" with present-in-work items and an auto-generated description; kind=other is the catch-all with instanceOf. The classic Person:/Agent:/Collective:/FOSS: page + sitelink are created like the forms. Portraits and logos (image uploads) are not written by this tool, and kind=other takes no raw statements — use wikibase-edit-entity for raw statement JSON. A create that matches an existing item (the same authority id or URL, or a highly similar class-filtered label) is refused by the wiki's duplication guard, which returns the existing item instead of creating — update that item instead, or set confirmDuplicate to force the create. A create whose label exactly matches an item whose sitelink points at another page returns a collision instead: choose collisionAction=reuse|delete|duplicate. When the wiki's response is lost and no item comes back, the tool checks whether an item with the expected label exists and reports the outcome before you retry.\n\nGroup-of-humans members: pass memberNames without memberDecisions to get the batch resolution (memberConfirmationRequired=1, nothing written), then call again with memberDecisions (and optional memberDetails) to create/reuse/update the Persons and the group in one write. The final members can also be supplied directly as members Q-ids. A group with members is expanded to those Persons when used as a Source author.\n\nResolve entity IDs with wikibase-search-entities first; a programming language accepts a label and is resolved. Set qid to update an existing item instead: statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed. For the field tables, property IDs and examples, call embeddable-describe-entity-type first.",
	inputSchema,
	annotations: {
		title: 'Add semantic entity',
		readOnlyHint: false,
		// Update mode replaces managed statements, so the tool can overwrite.
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'add semantic entity',
	target: (a) => a.qid ?? a.label ?? a.kind,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();

		// programmingLanguage accepts an item ID or an English label; resolve
		// a label to its Q-id here (the wiki module is entity-mode only).
		let programmingLanguage = args.programmingLanguage;
		if (args.programmingLanguage !== undefined && !/^[Qq]\d+$/.test(args.programmingLanguage)) {
			const resolved = await resolveItemIdOrLabel(ctx, args.programmingLanguage);
			if (resolved === undefined) {
				return ctx.format.invalidInput(
					`programmingLanguage "${args.programmingLanguage}" is neither an item ID nor an English label of an existing item.`,
				);
			}
			programmingLanguage = resolved;
		}

		const params: Record<string, string> = {
			action: 'addsemanticentity',
			kind: args.kind,
		};
		for (const field of SEMANTIC_ENTITY_FIELD_NAMES) {
			const value = field === 'programmingLanguage' ? programmingLanguage : args[field];
			if (value !== undefined && value !== '') {
				params[field] = value;
			}
		}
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
	kind: SemanticEntityKind;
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
