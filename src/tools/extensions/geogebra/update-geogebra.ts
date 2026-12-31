import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import { resolveContentField } from '../../../services/contentSource.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateClearField,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';
import { truthy } from './create-geogebra.ts';

const inputSchema = {
	page: z
		.string()
		.describe('The GeoGebra: page name (the namespace is implied), e.g. "CircleTangent".'),
	content: z
		.string()
		.optional()
		.describe(
			'New GeoGebra command block (one complete command per line). Omit it to edit only the facts. Pass content or sourcePath, not both.',
		),
	sourcePath: z
		.string()
		.optional()
		.describe(
			'Absolute path of a local file whose text becomes content, read from inside an allowed content root (MCP_CONTENT_ROOTS, default /veramiko). The response echoes contentSha256 and contentBytes of the text written. Pass content or sourcePath, not both.',
		),
	clear: z
		.array(z.string())
		.optional()
		.describe('Fact fields to remove (the field must not also carry a value).'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = ['clear', 'comment', 'sourcePath'] as const;

export const updateGeogebra: Tool<typeof inputSchema> = {
	name: 'geogebra-update',
	description:
		"Updates an existing GeoGebra: page's command block and/or semantic facts. Omit `content` to edit only the facts; provided facts replace the managed statements, and `clear` removes a fact field (it must not also carry a value — use the empty list to clear). The item is created first when the page has none. A page without an author or a licence returns missingAuthorship=true; the page shows a Fix banner. Resolve entity IDs with wikibase-search-entities first.",
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('animation', inputSchema, { clearField: true }),
	annotations: {
		title: 'Update GeoGebra page',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'update GeoGebra page',
	target: (a) => argString(a, 'page') ?? '',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const clearProblem = validateClearField(entry, 'animation', args.clear);
		if (clearProblem !== undefined) {
			return ctx.format.invalidInput(clearProblem);
		}
		const record = args as unknown as Record<string, unknown>;
		const supplied = resolveContentField(record.content, args.sourcePath);
		if (!supplied.ok) {
			return ctx.format.invalidInput(supplied.message);
		}
		if (supplied.content !== undefined) {
			record.content = supplied.content.text;
		}
		const prepared = await prepareContractFields(ctx, entry, 'animation', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const params: Record<string, string> = {
			action: 'addmediainfo',
			type: 'geogebra',
			update: '1',
			...prepared.prepared.params,
		};
		if (args.clear !== undefined && args.clear.length > 0) {
			params.clear = args.clear.join(',');
		}
		if (args.comment !== undefined && args.comment !== '') {
			params.summary = args.comment;
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addmediainfo response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			content?: {
				entityId?: string | null;
				pageTitle?: string;
				pageRevisionId?: number;
				missingAuthorship?: string | boolean;
				updated?: string | boolean;
			};
		};
		const content = response?.content;
		if (content?.pageTitle === undefined) {
			return ctx.format.invalidInput(
				'The wiki did not return the updated GeoGebra page; check that the page exists.',
			);
		}
		return ctx.format.ok({
			pageTitle: content.pageTitle,
			entityId: content.entityId ?? null,
			pageRevisionId: content.pageRevisionId,
			missingAuthorship: truthy(content.missingAuthorship),
			...(supplied.content !== undefined
				? { contentBytes: supplied.content.bytes, contentSha256: supplied.content.sha256 }
				: {}),
			updated: truthy(content.updated),
		});
	},
};
