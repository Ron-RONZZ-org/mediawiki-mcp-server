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
			'What the item holds: quotation (a quote with language), math (LaTeX source), or code-snippet (source code).',
		),
	qid: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q100')
		.optional()
		.describe(
			'Set to update an existing item instead of creating one. Managed statements (payload, provenance, subject fields) are replaced for fields provided here; blank fields keep the existing statements, and the class is never changed.',
		),
	confirmDuplicate: z
		.boolean()
		.optional()
		.describe(
			"Set true to create the item anyway when the wiki's duplication guard flags an existing item (the same authority id or URL, or a highly similar class-filtered label) as a duplicate of the record. The create is otherwise refused and the existing item returned instead. Forces the create; can produce a second item for the same content.",
		),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = ['kind', 'qid', 'confirmDuplicate', 'comment'] as const;

export const embeddableAddSpecialContent: Tool<typeof inputSchema> = {
	name: 'embeddable-add-special-content',
	description:
		"Creates or updates a quotation, mathematical expression or code-snippet item on a wiki with the EmbeddableContent extension, mirroring the Special:AddQuotation / AddMath / AddCodeSnippet forms, and returns the item ID and latest revision. Requires the edit right.\n\nThe item is created by the wiki's own special-content service (action=addspecialcontent): classified instance of the kind's class, payload handled exactly like the forms (math delimiters stripped, multi-line content backslash-escaped and decoded at render time), plus the provenance block you supply: attributedTo, source, sourceUrl and date. A quotation's content is stored as monolingual text in language, and a create needs attributedTo OR source — when only sources are given, the union of every source's authors is inherited (several sources and authors are allowed, one statement each); its added translations ride in translations. A math item's notes are accompanying wikitext notes: preNote renders above the expression, note below it; set contentIsWikitext=1 to parse the math CONTENT itself as free wikitext (e.g. a case-wise formula table) instead of LaTeX. Content items carry no description field and create no classic page. A create that matches an existing item (the same authority id or URL, or a highly similar class-filtered label) is refused by the wiki's duplication guard, which returns the existing item instead of creating — update that item instead, or set confirmDuplicate to force the create. When the wiki's response is lost and no item comes back, the tool checks whether an item with the submitted label exists and reports the outcome before you retry. To find existing entities — including the attributedTo person or source item — use wikibase-search-entities first.\n\nSet qid to update an existing item instead: statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed. For the field table, property IDs and a ready-to-submit example, call embeddable-describe-entity-type first.",
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('special-content', inputSchema, { kindField: 'kind' }),
	annotations: {
		title: 'Add special content',
		readOnlyHint: false,
		// Update mode replaces managed statements, so the tool can overwrite.
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'add special content',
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
			const missing = validateCreateFields(entry, 'special-content', kind, record);
			if (missing !== undefined) {
				return ctx.format.invalidInput(missing);
			}
		}

		// Contract fields are forwarded verbatim (the wiki validates); the
		// contract's resolve-item-label hook resolves programmingLanguage (an
		// item ID or an English label) to its Q-id before the call.
		const prepared = await prepareContractFields(ctx, entry, 'special-content', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const params: Record<string, string> = {
			action: 'addspecialcontent',
			kind,
			...prepared.prepared.params,
		};
		if (args.qid !== undefined) {
			params.qid = args.qid.toUpperCase();
		}
		if (args.confirmDuplicate === true) {
			params.confirmDuplicate = '1';
		}
		if (args.comment !== undefined && args.comment !== '') {
			params.summary = args.comment;
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addspecialcontent response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			content?: {
				entityId?: string;
				entityType?: string;
				latestRevisionId?: number;
				created?: boolean | string;
				updated?: boolean | string;
				duplicate?: boolean | string;
				duplicateOf?: string;
				duplicateLabel?: string;
				match?: string;
			};
		};

		const content = response?.content;
		if (content?.entityId === undefined) {
			// The wiki answered without creating: a duplication-guard refusal
			// names the existing item; anything else is a lost response whose
			// outcome is checked before the caller is told to retry.
			const duplicate = duplicateHitOf(content);
			if (duplicate !== undefined) {
				return duplicateHitResult(ctx, duplicate);
			}
			return unresolvedWriteResult(ctx, {
				noun: 'content item',
				mode: args.qid === undefined ? 'create' : 'update',
				label: argString(args, 'label'),
				qid: args.qid?.toUpperCase(),
				labelLanguage: argString(args, 'labelLanguage'),
			});
		}
		return ctx.format.ok({
			entityId: content.entityId,
			entityType: content.entityType,
			latestRevisionId: content.latestRevisionId,
			...(content.created === true || content.created === '1' ? { created: true } : {}),
			...(content.updated === true || content.updated === '1' ? { updated: true } : {}),
		});
	},
};
