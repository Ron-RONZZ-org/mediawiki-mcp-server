import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { sourceAdd } from './source-add.ts';
import { sourceAuthoritySearch } from './source-authority-search.ts';
import { sourceResolveAuthors } from './source-resolve-authors.ts';
import { sourceResolvePerson } from './source-resolve-person.ts';

/**
 * The source pack: citable-work creation (Special:AddSource), the external
 * authority cascade and batch person-name resolution (authors, editors).
 */
export const sourcePack: ExtensionPack = {
	id: 'source',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [sourceAdd, sourceAuthoritySearch, sourceResolveAuthors, sourceResolvePerson],
};
