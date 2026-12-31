import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Mwn } from 'mwn';
import type { ToolContext } from '../runtime/context.ts';
import { buildPageUrl } from '../wikis/utils.ts';
import { sitelinkedItemForPage } from './pageItem.ts';

/** The page a write lands on, or one of its sections as numbered at `latestId`. */
export interface EditTarget {
	readonly title: string;
	readonly section?: number;
	readonly latestId?: number;
}

interface ApiEditResponse {
	result?: string;
	pageid?: number;
	title?: string;
	newrevid?: number;
	newtimestamp?: string;
	contentmodel?: string;
}

export async function submitPageEdit(
	ctx: ToolContext,
	mwn: Mwn,
	failureVerb: string,
	params: Record<string, unknown>,
	{
		title,
		bot,
		content,
	}: {
		readonly title: string;
		readonly bot?: boolean;
		/** Byte length and SHA-256 of the text written, echoed back for verification. */
		readonly content?: { readonly bytes: number; readonly sha256: string };
	},
): Promise<CallToolResult> {
	const response =
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- mwn API response shape; trusted at this boundary
		(await ctx.edit.submit(mwn, params)) as { edit?: ApiEditResponse } | undefined;
	const edit = response?.edit;
	if (!edit || edit.result !== 'Success') {
		return ctx.format.error(
			'upstream_failure',
			`Failed to ${failureVerb}: ${JSON.stringify(edit ?? response)}`,
		);
	}
	const resolvedTitle = edit.title ?? title;
	// A page-save hook may create (or have created) the page's Wikibase item;
	// report it so a caller credits the item without searching for it. Omitted
	// on a wiki that is not a Wikibase repository; `null` when there is none.
	const wikibaseItem = await sitelinkedItemForPage(ctx, mwn, resolvedTitle);
	return ctx.format.ok({
		pageId: edit.pageid,
		title: resolvedTitle,
		latestRevisionId: edit.newrevid,
		latestRevisionTimestamp: edit.newtimestamp,
		contentModel: edit.contentmodel,
		...(bot === true ? { botMarked: await ctx.edit.botRight(mwn) } : {}),
		url: await buildPageUrl(ctx, resolvedTitle),
		...(wikibaseItem !== undefined ? { wikibaseItem } : {}),
		...(content !== undefined
			? { contentBytes: content.bytes, contentSha256: content.sha256 }
			: {}),
	});
}
