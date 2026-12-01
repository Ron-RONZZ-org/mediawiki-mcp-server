import { z, type ZodTypeAny } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { ANIMATION_FIELD_NAMES } from '../embeddable-content/generated/fieldContract.ts';

// The field set is the wiki's canonical animation contract (generated from
// contract/field-contract.json). `satisfies` fails compilation when the
// contract gains a field the tool does not expose, or drops one it still
// declares.
const FIELD_VALIDATORS = {
	page: z
		.string()
		.min(1)
		.max(255)
		.describe('The Animation: page name (the namespace is implied), e.g. "PolymerBasics/Newman".'),
	content: z
		.string()
		.min(1)
		.describe(
			'The animation document: a complete HTML document, or an SVG document (wrapped into the minimal HTML shell by the wiki).',
		),
	description: z
		.string()
		.max(2000)
		.optional()
		.describe('The item description. Defaults to the document\'s <meta name="description">.'),
	attributedTo: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated author/creator item IDs (attributed to).'),
	author: z
		.string()
		.max(250)
		.optional()
		.describe('Free-text author name (the author name property), for an unlinked author.'),
	source: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated source-work item IDs (source).'),
	sourceUrl: z.string().optional().describe('The source page URL (http/https).'),
	year: z
		.string()
		.regex(/^(\d{4})?$/, 'A four-digit year, e.g. 2026')
		.optional()
		.describe('The year, stored as a year-precision date.'),
	license: z
		.string()
		.regex(/^([Qq]\d+)?$/, 'An item ID, such as Q34')
		.optional()
		.describe('The licence item ID (the shared license property).'),
	licenseInfo: z
		.string()
		.max(250)
		.optional()
		.describe('Additional licence information, free text.'),
	topic: z
		.string()
		.optional()
		.describe('Comma/semicolon-separated item IDs for the topic the animation is about.'),
} satisfies Record<(typeof ANIMATION_FIELD_NAMES)[number], ZodTypeAny>;

const inputSchema = {
	...FIELD_VALIDATORS,
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

export const createAnimation: Tool<typeof inputSchema> = {
	name: 'animation-create',
	description:
		'Creates an Animation: page and its semantic item in one call on a wiki with the Animations and EmbeddableContent extensions. `page` and `content` are required; `content` is a complete HTML document or an SVG (the wiki wraps an SVG into the minimal HTML shell the sandboxed frame serves). The item is labelled "<leaf title> (Animation)" and classified `instance of animation`; the optional facts become its statements: attributedTo (author entities), author (free-text author name), source (source-work entities), sourceUrl, year, license, licenseInfo and topic. A missing author or license is allowed (the returned missingAuthorship flag is true and the page shows a Fix banner). Use update-animation for an existing page. Resolve entity IDs with wikibase-search-entities first.',
	inputSchema,
	annotations: {
		title: 'Create animation',
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'create animation',
	target: (a) => a.page,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params = buildParams(args);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addanimation response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			content?: {
				entityId?: string | null;
				pageTitle?: string;
				pageRevisionId?: number;
				missingAuthorship?: string | boolean;
				created?: string | boolean;
			};
		};
		const content = response?.content;
		if (content?.pageTitle === undefined) {
			return ctx.format.invalidInput(
				'The wiki did not return the created animation page; check the page name and content.',
			);
		}
		return ctx.format.ok({
			pageTitle: content.pageTitle,
			entityId: content.entityId ?? null,
			pageRevisionId: content.pageRevisionId,
			missingAuthorship: truthy(content.missingAuthorship),
			created: truthy(content.created),
		});
	},
};

/** The wiki action params for one animation tool call. */
export function buildParams(args: Record<string, unknown>): Record<string, string> {
	const params: Record<string, string> = {
		action: 'addanimation',
		page: String(args.page),
	};
	for (const field of ANIMATION_FIELD_NAMES) {
		const value = args[field];
		if (field !== 'page' && typeof value === 'string' && value !== '') {
			params[field] = value;
		}
	}
	if (typeof args.comment === 'string' && args.comment !== '') {
		params.summary = args.comment;
	}
	return params;
}

export function truthy(value: string | boolean | undefined): boolean {
	return value === true || value === '1';
}
