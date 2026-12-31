import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../runtime/tool.ts';
import type { ToolContext } from '../runtime/context.ts';
import { formatEditComment } from '../wikis/utils.ts';
import { submitPageEdit } from '../services/pageEdit.ts';
import { resolveRequiredText } from '../services/contentSource.ts';
import { interfaceRightsHint } from '../errors/tailoredErrors.ts';

const inputSchema = {
	source: z
		.string()
		.optional()
		.describe(
			'Page content in the format specified by the contentModel parameter. Pass source or sourcePath, not both.',
		),
	sourcePath: z
		.string()
		.optional()
		.describe(
			'Absolute path of a local file whose text becomes the page content, read from inside an allowed content root (MCP_CONTENT_ROOTS, default /veramiko). The response echoes contentSha256 and contentBytes of the text written. Pass source or sourcePath, not both.',
		),
	title: z.string().describe('Wiki page title'),
	comment: z.string().optional().describe('Reason for creating the page'),
	contentModel: z
		.string()
		.optional()
		.describe(
			"Content model of the new page. If omitted, MediaWiki picks the default for the title's namespace.",
		),
	bot: z
		.boolean()
		.optional()
		.describe(
			'Marks the edit as a bot edit, which Special:RecentChanges hides by default. Takes effect only when the authenticated account has the `bot` right (granted by the bot group, or by the high-volume grant on a bot password or OAuth consumer); without it the edit saves unflagged and the response reports botMarked: false. Use when performing bulk or automated edit runs, or when the user requests it.',
		),
} as const;

export const createPage: Tool<typeof inputSchema> = {
	name: 'create-page',
	description:
		"Creates a new wiki page with the provided content and returns the new page's title, page ID, and first revision ID. On a Wikibase repository the response also carries `wikibaseItem`: the Q-id of the item sitelinked to the page (a page-save hook may create it), or null when the page has no item; use it instead of searching for the item. Fails if a page with the given title already exists; for existing pages, use update-page. The content comes from `source` or from a local file named by `sourcePath` (mutually exclusive); with `sourcePath` the server reads the file itself instead of the caller sending its text, and the response echoes contentSha256 and contentBytes. The optional contentModel parameter selects a non-default content format (e.g. javascript, css); when omitted, MediaWiki picks the default for the title's namespace. For building up a large page across multiple calls, pair create-page with chained update-page(operation='append') calls, each adding a chunk.",
	inputSchema,
	annotations: {
		title: 'Create page',
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'create page',
	tailoredErrors: { 'protectednamespace-interface': interfaceRightsHint },
	target: (a) => a.title,

	async handle(
		{ source, sourcePath, title, comment, contentModel, bot },
		ctx: ToolContext,
	): Promise<CallToolResult> {
		const resolved = resolveRequiredText(source, sourcePath, 'source');
		if (!resolved.ok) {
			return ctx.format.invalidInput(resolved.message);
		}
		const content = resolved.content;
		const text = content.text;
		const mwn = await ctx.mwn();
		// Not mwn.create(), which marks every edit as a bot edit unless told otherwise.
		const params = {
			action: 'edit',
			title,
			text,
			summary: formatEditComment(ctx, 'create-page', comment),
			createonly: true,
			...(contentModel !== undefined ? { contentmodel: contentModel } : {}),
			...(bot === true ? { bot: true } : {}),
		};
		return submitPageEdit(ctx, mwn, 'create page', params, {
			title,
			bot,
			content,
		});
	},
};
