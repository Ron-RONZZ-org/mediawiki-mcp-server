import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateClearField,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';
import { truthy } from './create-geogebra.ts';

const inputSchema = {
	clear: z
		.array(z.string())
		.optional()
		.describe('Fact fields to remove (the field must not also carry a value).'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = ['clear', 'comment'] as const;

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
			updated: truthy(content.updated),
		});
	},
};
