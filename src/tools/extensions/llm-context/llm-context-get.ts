import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { truncateByBytes } from '../../../results/truncation.ts';
import { ITEM_ID } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';

const inputSchema = {
	title: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Wiki page title (any namespace). A Source: page resolves to its canonical Source text exactly like its Copy LLM context link; a File: page includes the media link. Pass either title or itemId.',
		),
	itemId: z
		.string()
		.regex(ITEM_ID, 'A Source item ID, such as Q100')
		.optional()
		.describe(
			'A Source item ID (Q…), addressing its canonical LLM-context companion directly. Pass either title or itemId.',
		),
	pageFrom: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('First physical page of a Source text (with pageTo; omit for the whole document).'),
	pageTo: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('Last physical page of a Source text (defaults to pageFrom).'),
	sectionFrom: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('First numbered section of a Source text (with sectionTo).'),
	sectionTo: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('Last numbered section of a Source text (defaults to sectionFrom).'),
	section: z
		.number()
		.int()
		.nonnegative()
		.optional()
		.describe(
			'Wikitext section number of a page target (0 = lead), matching the wiki raw action section parameter.',
		),
	media: z
		.boolean()
		.optional()
		.default(false)
		.describe("Include the Source item's media manifest (item targets)."),
	maxBytes: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('Cap on the bytes returned for the text. Defaults to MCP_CONTENT_MAX_BYTES.'),
} as const;

interface LlmContextPayload {
	kind?: string;
	title?: string;
	text?: string;
	contentType?: string;
	url?: string;
	citation?: string;
	pageCount?: number;
	sectionCount?: number;
	media?: unknown;
}

interface LlmContextResponse {
	llmcontext?: LlmContextPayload;
}

export const llmContextGet: Tool<typeof inputSchema> = {
	name: 'llm-context-get',
	description:
		"Returns the LLM context of a wiki page or a Source item through the wiki's action=llmcontext: the expanded page wikitext (templates, parser functions and nested <ref> citations expanded; the Source APA citation on Source: pages; the media link on File: pages) or a Source item's canonical text (APA citation, page/section outline and optional media manifest), under the session account's own read rights — no copied link or access token is needed. Enabled only when the wiki has the LibreScienceTools extension.\n\nUse this instead of get-page-content when you need the fully expanded text an LLM should cite rather than the editable source, and instead of get-file-text when you need a Source's canonical LLM context with page/section ranges. Use it to load the wiki's LLM-facing procedure pages before a contributing task, for example Help:Contributing/LLMGuide and its subpages. For the raw wikitext to edit use get-page-content; for a PDF's extracted text use get-file-text; for an item's HTML rendering use content-get-embed; for the item's statements use wikibase-get-entity. Large Source documents without a range return their section outline or recorded table of contents first; then request a page or section range.",
	inputSchema,
	annotations: {
		title: 'Get LLM context',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'fetch LLM context',
	target: (a) => a.title ?? a.itemId ?? '',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const title = args.title?.trim() ?? '';
		const itemId = args.itemId?.trim().toUpperCase() ?? '';
		if ((title === '') === (itemId === '')) {
			return ctx.format.invalidInput('Pass exactly one of title or itemId.');
		}
		const params: Record<string, string> = {
			action: 'llmcontext',
			format: 'json',
			formatversion: '2',
		};
		if (title !== '') {
			params.title = title;
		} else {
			params.item = itemId;
		}
		if (args.pageFrom !== undefined) {
			params.pagefrom = String(args.pageFrom);
		}
		if (args.pageTo !== undefined) {
			params.pageto = String(args.pageTo);
		}
		if (args.sectionFrom !== undefined) {
			params.sectionfrom = String(args.sectionFrom);
		}
		if (args.sectionTo !== undefined) {
			params.sectionto = String(args.sectionTo);
		}
		if (args.section !== undefined) {
			params.section = String(args.section);
		}
		if (args.media) {
			params.media = '1';
		}

		const mwn = await ctx.mwn();
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=llmcontext response shape; trusted at this boundary
		const response = (await mwn.request(params)) as LlmContextResponse;
		const payload = response.llmcontext;
		if (payload === undefined || typeof payload.text !== 'string') {
			return ctx.format.error(
				'upstream_failure',
				`The llmcontext API returned no content for "${title || itemId}".`,
			);
		}
		const truncated = truncateByBytes(payload.text, args.maxBytes);
		return ctx.format.ok({
			kind: payload.kind ?? '',
			title: payload.title ?? (title || itemId),
			contentType: payload.contentType ?? '',
			url: payload.url ?? '',
			...(payload.citation !== undefined && payload.citation !== ''
				? { citation: payload.citation }
				: {}),
			...(typeof payload.pageCount === 'number' ? { pageCount: payload.pageCount } : {}),
			...(typeof payload.sectionCount === 'number' ? { sectionCount: payload.sectionCount } : {}),
			...(payload.media !== undefined ? { media: payload.media } : {}),
			text: truncated.text,
			truncated: truncated.truncated,
			totalBytes: truncated.totalBytes,
		});
	},
};
