import type { Mwn } from 'mwn';
import type { ToolContext } from '../runtime/context.ts';
import { errorMessage } from '../errors/errorMessage.ts';

/**
 * The sitelink site id of a Wikibase repository. Matches the default
 * `wikibase-setsitelink` uses, which is the repository's own site.
 */
const SITELINK_SITE = 'wikibase';

interface WbGetEntitiesResponse {
	entities?: Record<
		string,
		{ id?: string; missing?: string; sitelinks?: Record<string, { title?: string }> }
	>;
	success?: number;
	error?: { code?: string; info?: string };
}

/**
 * The item sitelinked to a page, read from the sitelink store by title.
 *
 * `wbgetentities&sites=…&titles=…` queries the sitelink table the page-save
 * hook writes synchronously, so it is correct on the first read after an
 * edit. The `wikibase_item` page property is NOT used: it is computed during
 * the revision parse, which runs before the page-save hook writes the
 * sitelink, so it stays absent until a later reparse.
 *
 * Returns:
 * - `undefined` — the wiki is not a Wikibase repository (the field is not
 *   applicable, so callers should omit it);
 * - `null` — a Wikibase wiki, but the page has no sitelinked item;
 * - a Q-id — the page's item.
 *
 * Best-effort: a failed lookup never fails the edit, and is logged at warning
 * level with the page title.
 */
export async function sitelinkedItemForPage(
	ctx: ToolContext,
	mwn: Mwn,
	title: string,
): Promise<string | null | undefined> {
	const inspection = await ctx.wikiProbe.inspect(ctx.wiki.key);
	if (!inspection.reachable || !inspection.extensions.has('WikibaseRepository')) {
		return undefined;
	}
	try {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wbgetentities response shape; trusted at this boundary
		const response = (await mwn.request({
			action: 'wbgetentities',
			sites: SITELINK_SITE,
			titles: title,
			props: 'sitelinks',
			format: 'json',
			formatversion: '2',
		})) as WbGetEntitiesResponse;
		if (response?.error !== undefined) {
			ctx.logger.warning('wbgetentities by title failed; omitting the sitelinked item', {
				title,
				error: response.error.code ?? response.error.info,
			});
			return null;
		}
		for (const entity of Object.values(response?.entities ?? {})) {
			if (typeof entity?.id === 'string' && /^Q\d+$/.test(entity.id)) {
				return entity.id;
			}
		}
		return null;
	} catch (err) {
		ctx.logger.warning('wbgetentities by title failed; omitting the sitelinked item', {
			title,
			error: errorMessage(err),
		});
		return null;
	}
}
