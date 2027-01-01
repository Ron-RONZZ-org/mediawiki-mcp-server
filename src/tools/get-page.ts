import { getPageContent } from './get-page-content.ts';

/**
 * Compatibility alias for `get-page-content`, kept permanently for prompts and
 * clients that use the upstream tool name. Not listed in the README or the
 * prompt guidance; new callers should use `get-page-content`.
 */
export const getPage = {
	...getPageContent,
	name: 'get-page',
	description: `Compatibility alias for get-page-content. ${getPageContent.description}`,
	annotations: {
		...getPageContent.annotations,
		title: 'Get page',
	},
};
