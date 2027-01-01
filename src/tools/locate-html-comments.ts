import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Mwn } from 'mwn';
import type { Tool } from '../runtime/tool.ts';
import type { ToolContext } from '../runtime/context.ts';
import { buildPageUrl } from '../wikis/utils.ts';
import { contentMaxBytes, truncateByBytes, type TruncationInfo } from '../results/truncation.ts';
import type { CommentedSectionRef } from '../results/sectionRef.ts';
import { resolveSectionName } from '../services/sectionService.ts';
import { findHtmlComments, placeHtmlComments } from '../services/htmlComments.ts';
import type { ApiRevisionLike } from '../services/revisionNormalize.ts';

const MAX_TITLES = 50;

const inputSchema = {
	titles: z.array(z.string()).describe(`Array of wiki page titles (1..${MAX_TITLES})`),
	section: z
		.union([z.number().int().nonnegative(), z.string().min(1)])
		.optional()
		.describe(
			'Only comments in this section: section number (0 = lead; 1..N = heading sections) or a heading name.',
		),
	revisionId: z
		.number()
		.int()
		.positive()
		.optional()
		.describe(
			'Inspect this revision instead of the latest one. Only valid when a single title is given.',
		),
	maxBytes: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('Cap on the comment text returned for one call. Defaults to MCP_CONTENT_MAX_BYTES.'),
} as const;

type LocateArgs = z.infer<z.ZodObject<typeof inputSchema>>;

interface ApiPageLike {
	pageid?: number;
	title?: string;
	missing?: boolean;
	revisions?: ApiRevisionLike[];
}

interface Alias {
	from: string;
	to: string;
}

interface ResolvedPage {
	requestedTitle: string;
	title: string;
	redirectedFrom?: string;
	pageId?: number;
	revisionId?: number;
	latestRevisionId?: number;
	revisionTimestamp?: string;
	contentModel?: string;
	size?: number;
	source: string;
}

interface LocatedComment {
	id: number;
	section: string;
	heading: string | null;
	editable: boolean;
	text: string;
	line: number;
}

interface PagePayload {
	requestedTitle?: string;
	title: string;
	redirectedFrom?: string;
	pageId?: number;
	revisionId?: number;
	latestRevisionId?: number;
	revisionTimestamp?: string;
	contentModel?: string;
	size?: number;
	url?: string;
	commentCount: number;
	outline: CommentedSectionRef[];
	comments: LocatedComment[];
	sectionAttribution?: 'approximate';
	warnings?: string[];
	truncation?: TruncationInfo;
}

function validateArgs({ titles, revisionId }: LocateArgs): string | undefined {
	if (titles.length === 0) {
		return 'titles must contain at least one entry';
	}
	if (titles.length > MAX_TITLES) {
		return `titles must contain at most ${MAX_TITLES} entries`;
	}
	if (revisionId !== undefined && titles.length !== 1) {
		return 'revisionId is valid only when a single title is given';
	}
	return undefined;
}

function normaliseTitle(title: string): string {
	return title.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

function resolveChain(
	requested: string,
	aliasTo: Map<string, string>,
	redirectFrom: Set<string>,
): { resolved: string; viaRedirect: boolean } {
	let cur = requested;
	let viaRedirect = false;
	const seen = new Set<string>();
	while (aliasTo.has(cur) && !seen.has(cur)) {
		seen.add(cur);
		if (redirectFrom.has(cur)) {
			viaRedirect = true;
		}
		cur = aliasTo.get(cur)!;
	}
	return { resolved: cur, viaRedirect };
}

async function fetchLatestPages(
	mwn: Mwn,
	titles: string[],
): Promise<{ pages: ApiPageLike[]; aliasTo: Map<string, string>; redirectFrom: Set<string> }> {
	const responses = await mwn.massQuery(
		{
			action: 'query',
			titles,
			prop: 'revisions',
			rvprop: 'ids|timestamp|contentmodel|size|content',
			rvslots: 'main',
			redirects: true,
			formatversion: '2',
		},
		'titles',
	);
	const pages: ApiPageLike[] = [];
	const aliasTo = new Map<string, string>();
	const redirectFrom = new Set<string>();
	for (const response of responses) {
		if (response instanceof Error) {
			throw response;
		}
		const query = (
			response as
				| { query?: { normalized?: Alias[]; redirects?: Alias[]; pages?: ApiPageLike[] } }
				| undefined
		)?.query;
		if (!query) {
			continue;
		}
		for (const entry of query.normalized ?? []) {
			aliasTo.set(entry.from, entry.to);
		}
		for (const entry of query.redirects ?? []) {
			aliasTo.set(entry.from, entry.to);
			redirectFrom.add(entry.from);
		}
		pages.push(...(query.pages ?? []));
	}
	return { pages, aliasTo, redirectFrom };
}

async function fetchRevisionPage(
	mwn: Mwn,
	ctx: ToolContext,
	requestedTitle: string,
	revisionId: number,
): Promise<{ page: ResolvedPage } | { error: string; category: 'not_found' | 'invalid_input' }> {
	const response = await mwn.request({
		action: 'query',
		revids: String(revisionId),
		prop: 'revisions',
		rvprop: 'ids|timestamp|contentmodel|size|content',
		rvslots: 'main',
		formatversion: '2',
	});
	const query = (response as { query?: { pages?: ApiPageLike[] } } | undefined)?.query;
	const page = (query?.pages ?? []).find((p) => !p.missing && p.revisions !== undefined);
	const rawRev = page?.revisions?.[0];
	if (page === undefined || rawRev === undefined) {
		return { error: `Revision ${revisionId} not found`, category: 'not_found' };
	}
	const rev = ctx.revision.normalise(rawRev);
	const title = page.title ?? requestedTitle;
	if (normaliseTitle(title) !== normaliseTitle(requestedTitle)) {
		return {
			error: `Revision ${revisionId} belongs to page "${title}", not "${requestedTitle}"`,
			category: 'invalid_input',
		};
	}
	const latestResponse = await mwn.request({
		action: 'query',
		titles: title,
		prop: 'revisions',
		rvprop: 'ids',
		rvlimit: 1,
		formatversion: '2',
	});
	const latestQuery = (latestResponse as { query?: { pages?: ApiPageLike[] } } | undefined)?.query;
	const latestId = latestQuery?.pages?.[0]?.revisions?.[0]?.revid;
	return {
		page: {
			requestedTitle,
			title,
			pageId: page.pageid,
			revisionId: rev.revid ?? revisionId,
			latestRevisionId: latestId ?? rev.revid ?? revisionId,
			revisionTimestamp: rev.timestamp,
			contentModel: rev.contentmodel,
			size: rev.size,
			...(rev.content !== undefined ? { source: rev.content } : { source: '' }),
		},
	};
}

async function resolvePages(
	mwn: Mwn,
	ctx: ToolContext,
	args: LocateArgs,
): Promise<
	| { pages: ResolvedPage[]; missing: string[] }
	| { error: string; category: 'not_found' | 'invalid_input' }
> {
	if (args.revisionId !== undefined) {
		const result = await fetchRevisionPage(mwn, ctx, args.titles[0], args.revisionId);
		if ('error' in result) {
			return { error: result.error, category: result.category };
		}
		return { pages: [result.page], missing: [] };
	}
	const { pages, aliasTo, redirectFrom } = await fetchLatestPages(mwn, args.titles);
	const byTitle = new Map<string, ApiPageLike>();
	for (const page of pages) {
		if (page.title !== undefined) {
			byTitle.set(page.title, page);
		}
	}
	const resolvedPages: ResolvedPage[] = [];
	const missing: string[] = [];
	const missingSeen = new Set<string>();
	const emitted = new Set<string>();
	for (const requested of args.titles) {
		const { resolved, viaRedirect } = resolveChain(requested, aliasTo, redirectFrom);
		const page = byTitle.get(resolved);
		if (page === undefined || page.missing === true) {
			if (!missingSeen.has(requested)) {
				missingSeen.add(requested);
				missing.push(requested);
			}
			continue;
		}
		const title = page.title ?? resolved;
		if (emitted.has(title)) {
			continue;
		}
		emitted.add(title);
		const rawRev = page.revisions?.[0];
		const rev = rawRev === undefined ? undefined : ctx.revision.normalise(rawRev);
		resolvedPages.push({
			requestedTitle: requested,
			title,
			...(viaRedirect ? { redirectedFrom: requested } : {}),
			pageId: page.pageid,
			revisionId: rev?.revid,
			latestRevisionId: rev?.revid,
			revisionTimestamp: rev?.timestamp,
			contentModel: rev?.contentmodel,
			size: rev?.size,
			source: rev?.content ?? '',
		});
	}
	return { pages: resolvedPages, missing };
}

function commentRowBytes(comment: LocatedComment): number {
	return Buffer.byteLength(JSON.stringify(comment), 'utf8');
}

/** Truncates one comment's text so its JSON row fits `budget` bytes. */
function fitCommentText(
	comment: LocatedComment,
	budget: number,
): { comment: LocatedComment; bytes: number } | undefined {
	const base = commentRowBytes({ ...comment, text: '' });
	if (base > budget) {
		return undefined;
	}
	let limit = budget - base;
	let fitted = { ...comment, text: truncateByBytes(comment.text, limit).text };
	let bytes = commentRowBytes(fitted);
	while (bytes > budget && fitted.text.length > 0) {
		limit = Math.max(0, Math.floor(limit / 2));
		fitted = { ...comment, text: truncateByBytes(comment.text, limit).text };
		bytes = commentRowBytes(fitted);
		if (limit === 0) {
			break;
		}
	}
	return bytes <= budget ? { comment: fitted, bytes } : undefined;
}

export const locateHtmlComments: Tool<typeof inputSchema> = {
	name: 'locate-html-comments',
	description:
		'Locates the HTML comments (`<!-- … -->`) in one or many wiki pages without returning the page source. Returns the page metadata (revision id, latest revision id, size, URL), the sections that carry comments — numbered as section= addresses them, each with its comment count — and every comment with its section number, heading and 1-based line number. Comment text is returned with the `<!--` and `-->` markers stripped; comments inside <nowiki>, <pre>, <syntaxhighlight>, <source>, <templatedata> and <code> blocks are not comments and are skipped. Use this instead of get-page-content or get-pages when you want the HTML comments (for example editorial advices) without reading the whole page; for the page source itself use get-page-content. Accepts up to 50 titles per call; missing pages are reported inline (not as errors). revisionId inspects a specific revision (default: the latest) and is valid only with a single title; section narrows to one section number or heading name. Comment text is capped at MCP_CONTENT_MAX_BYTES (75000 by default) across the response; maxBytes lowers that cap for one call.',
	inputSchema,
	annotations: {
		title: 'Locate HTML comments',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'locate HTML comments',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const validationError = validateArgs(args);
		if (validationError !== undefined) {
			return ctx.format.invalidInput(validationError);
		}

		const mwn = await ctx.mwn();
		const resolved = await resolvePages(mwn, ctx, args);
		if ('error' in resolved) {
			return resolved.category === 'not_found'
				? ctx.format.notFound(resolved.error)
				: ctx.format.invalidInput(resolved.error);
		}

		const assembled: PagePayload[] = [];
		for (const page of resolved.pages) {
			const entries = await ctx.sections.list(mwn, page.title, page.revisionId);
			let sectionNumber: string | undefined;
			if (args.section !== undefined) {
				const resolution = resolveSectionName(String(args.section), entries);
				if ('error' in resolution) {
					return ctx.format.invalidInput(`${page.title}: ${resolution.error}`);
				}
				sectionNumber = String(resolution.number);
			}
			const totalBytes = page.size ?? Buffer.byteLength(page.source, 'utf8');
			const report = placeHtmlComments({
				source: page.source,
				totalBytes,
				comments: findHtmlComments(page.source),
				sectionEntries: entries,
			});
			const placed =
				sectionNumber === undefined
					? report.comments
					: report.comments.filter((comment) => comment.section === sectionNumber);
			const outline =
				sectionNumber === undefined
					? report.outline
					: report.outline.filter((ref) => ref.section === sectionNumber);
			const comments: LocatedComment[] = placed.map((comment, index) => ({
				id: index + 1,
				...comment,
			}));
			assembled.push({
				...(page.requestedTitle !== page.title ? { requestedTitle: page.requestedTitle } : {}),
				title: page.title,
				...(page.redirectedFrom !== undefined ? { redirectedFrom: page.redirectedFrom } : {}),
				pageId: page.pageId,
				revisionId: page.revisionId,
				latestRevisionId: page.latestRevisionId,
				revisionTimestamp: page.revisionTimestamp,
				contentModel: page.contentModel,
				size: page.size,
				url: await buildPageUrl(ctx, page.title),
				commentCount: comments.length,
				outline,
				comments,
				...(report.approximate ? { sectionAttribution: 'approximate' as const } : {}),
				...(report.warning !== undefined ? { warnings: [report.warning] } : {}),
			});
		}

		const { pages, omitted } = fitToBudget(assembled, args.maxBytes ?? contentMaxBytes());
		const payload = {
			pages,
			...(resolved.missing.length > 0 ? { missing: resolved.missing } : {}),
			...(omitted.length > 0
				? {
						truncation: {
							reason: 'more-available' as const,
							returnedCount: pages.length,
							itemNoun: 'pages',
							toolName: 'locate-html-comments',
							continueWith: { param: 'titles', value: omitted.join('|') },
						},
					}
				: {}),
		};
		return ctx.format.ok(payload);
	},
};

/**
 * Caps the comment rows across the response at the byte budget. Pages whose
 * comments fit are returned whole; the first page that does not fit keeps the
 * comments that do (its first comment's text truncated when needed) and carries
 * a content-truncated marker; pages after it with comments are named in the
 * top-level continuation. Pages with no comments carry no cost and stay.
 */
function fitToBudget(
	assembled: PagePayload[],
	budget: number,
): { pages: PagePayload[]; omitted: string[] } {
	const pages: PagePayload[] = [];
	const omitted: string[] = [];
	let remaining = budget;
	let exhausted = false;
	for (const page of assembled) {
		if (page.comments.length === 0) {
			pages.push(page);
			continue;
		}
		if (exhausted) {
			omitted.push(page.requestedTitle ?? page.title);
			continue;
		}
		const totalBytes = page.comments.reduce((n, c) => n + commentRowBytes(c), 0);
		if (totalBytes <= remaining) {
			pages.push(page);
			remaining -= totalBytes;
			continue;
		}
		const kept: LocatedComment[] = [];
		let keptBytes = 0;
		for (const comment of page.comments) {
			const size = commentRowBytes(comment);
			if (keptBytes + size <= remaining) {
				kept.push(comment);
				keptBytes += size;
				continue;
			}
			if (kept.length === 0 && remaining > 0) {
				const fitted = fitCommentText(comment, remaining);
				if (fitted !== undefined) {
					kept.push(fitted.comment);
					keptBytes += fitted.bytes;
				}
			}
			break;
		}
		exhausted = true;
		remaining = 0;
		if (kept.length === 0) {
			omitted.push(page.requestedTitle ?? page.title);
			continue;
		}
		pages.push({
			...page,
			comments: kept,
			truncation: {
				reason: 'content-truncated',
				returnedBytes: keptBytes,
				totalBytes,
				itemNoun: 'comments',
				toolName: 'locate-html-comments',
				remedyHint:
					'To see the remaining comments, narrow the call with section= or read the page source with get-page-content.',
			},
		});
	}
	return { pages, omitted };
}
