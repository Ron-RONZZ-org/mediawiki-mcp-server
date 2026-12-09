import { z, type ZodTypeAny } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import {
	ANIMATION_CLEARABLE_FIELDS,
	ANIMATION_FIELD_NAMES,
} from '../embeddable-content/generated/fieldContract.ts';
import { buildGeogebraParams, truthy } from './create-geogebra.ts';

const FIELD_VALIDATORS = {
	page: z
		.string()
		.min(1)
		.max(255)
		.describe('The existing GeoGebra: page name (the namespace is implied).'),
	content: z
		.string()
		.min(1)
		.optional()
		.describe('Replace the command block (one complete command per line). Omit to keep it.'),
	description: z.string().max(2000).optional(),
	attributedTo: z.string().optional().describe('Comma/semicolon-separated author item IDs.'),
	author: z.string().max(250).optional().describe('Free-text author name.'),
	source: z.string().optional().describe('Comma/semicolon-separated source-work item IDs.'),
	sourceUrl: z.string().optional().describe('The source page URL (http/https).'),
	year: z
		.string()
		.regex(/^(\d{4})?$/, 'A four-digit year, e.g. 2026')
		.optional(),
	license: z
		.string()
		.regex(/^([Qq]\d+)?$/, 'An item ID, such as Q34')
		.optional(),
	licenseInfo: z.string().max(250).optional(),
	topic: z.string().optional().describe('Comma/semicolon-separated topic item IDs.'),
} satisfies Record<(typeof ANIMATION_FIELD_NAMES)[number], ZodTypeAny>;

const inputSchema = {
	...FIELD_VALIDATORS,
	clear: z
		.array(z.enum(ANIMATION_CLEARABLE_FIELDS))
		.optional()
		.describe('Fact fields to remove (the field must not also carry a value).'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

export const updateGeogebra: Tool<typeof inputSchema> = {
	name: 'geogebra-update',
	description:
		"Updates an existing GeoGebra: page's command block and/or semantic facts. Omit `content` to edit only the facts; provided facts replace the managed statements, and `clear` removes a fact field (it must not also carry a value — use the empty list to clear). The item is created first when the page has none. A page without an author or a licence returns missingAuthorship=true; the page shows a Fix banner. Resolve entity IDs with wikibase-search-entities first.",
	inputSchema,
	annotations: {
		title: 'Update GeoGebra page',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'update GeoGebra page',
	target: (a) => a.page,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params = buildGeogebraParams(args);
		params.update = '1';
		if (args.clear !== undefined && args.clear.length > 0) {
			params.clear = args.clear.join(',');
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
