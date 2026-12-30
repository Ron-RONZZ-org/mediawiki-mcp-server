import type { ExtensionPack } from '../types.ts';
import { citationGetCitation } from './citation-get-citation.ts';

export const wikibaseCitationPack: ExtensionPack = {
	id: 'citation',
	extensionNames: ['WikibaseCitation'],
	tools: [citationGetCitation],
	// `invalidentity` (shared with the LibreScienceTools API) is declared on the
	// content pack; declaring it here too would fail startup.
	errorCodes: {
		entitynotfound: 'not_found',
	},
};
