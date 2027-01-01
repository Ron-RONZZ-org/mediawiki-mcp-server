import type { Tool } from '../runtime/tool.ts';
import { extensionPacks } from './extensions/index.ts';

import { getPageContent } from './get-page-content.ts';
import { exportPageToFile } from './export-page-to-file.ts';
// Permanent compatibility alias for the upstream tool name.
import { getPage } from './get-page.ts';
import { getPages } from './get-pages.ts';
import { getPageHistory } from './get-page-history.ts';
import { getRecentChanges } from './get-recent-changes.ts';
import { searchPage } from './search-page.ts';
import { searchPageByPrefix } from './search-page-by-prefix.ts';
import { parseWikitext } from './parse-wikitext.ts';
import { locateHtmlComments } from './locate-html-comments.ts';
import { comparePages } from './compare-pages.ts';
import { getFileInfo } from './get-file-info.ts';
import { getFileContent } from './get-file-content.ts';
import { getFileText } from './get-file-text.ts';
import { renderSvg } from './render-svg.ts';
// Deprecated aliases; removed in a future major release.
import { getFile } from './get-file.ts';
import { getFileData } from './get-file-data.ts';
import { imageSearch } from './image-search.ts';
import { fetchMedia } from './fetch-media.ts';
import { getRevision } from './get-revision.ts';
import { getSiteInfo } from './get-site-info.ts';
import { getCategoryMembers } from './get-category-members.ts';
import { getLinksHere } from './get-links-here.ts';
import { listWikis } from './list-wikis.ts';
import { listUploadDirs } from './list-upload-dirs.ts';
import { whoami } from './whoami.ts';
import { createPage } from './create-page.ts';
import { updatePage } from './update-page.ts';
import { movePage } from './move-page.ts';
import { deletePage } from './delete-page.ts';
import { undeletePage } from './undelete-page.ts';
import { protectPage } from './protect-page.ts';
import { uploadFile } from './upload-file.ts';
import { uploadFileFromUrl } from './upload-file-from-url.ts';
import { updateFile } from './update-file.ts';
import { updateFileFromUrl } from './update-file-from-url.ts';
import { oauthStatus } from './oauth-status.ts';
import { oauthLogout } from './oauth-logout.ts';

// Every tool but the wiki-management ones: the core tools and each extension
// pack's. registerAllTools registers this list and the read-only gate reads it,
// so the two cannot disagree.
//
// `Tool<any>` widens the heterogeneous-schema array; `inputSchema: TSchema`
// is invariant in `TSchema`, so `Tool<never>` and `Tool<ZodRawShape>` both
// fail this assignment. The dispatcher's own generic re-narrows TSchema
// when each tool's handler is wrapped.
// oxlint-disable-next-line typescript/no-explicit-any
export const standardTools: Tool<any>[] = [
	getPageContent,
	exportPageToFile,
	getPage,
	getPages,
	getPageHistory,
	getRecentChanges,
	searchPage,
	searchPageByPrefix,
	parseWikitext,
	locateHtmlComments,
	comparePages,
	getFileInfo,
	getFileContent,
	getFileText,
	renderSvg,
	// Deprecated aliases; removed in a future major release.
	getFile,
	getFileData,
	getRevision,
	getSiteInfo,
	getCategoryMembers,
	getLinksHere,
	imageSearch,
	fetchMedia,
	listWikis,
	listUploadDirs,
	whoami,
	createPage,
	updatePage,
	movePage,
	deletePage,
	undeletePage,
	protectPage,
	uploadFile,
	uploadFileFromUrl,
	updateFile,
	updateFileFromUrl,
	oauthStatus,
	oauthLogout,
	...extensionPacks.flatMap((pack) => pack.tools),
];
