import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { contentAdd } from './content-add.ts';
import { contentGetEmbed } from './content-get-embed.ts';

/**
 * The content pack: quotation, mathematical-expression and code-snippet item
 * creation plus the embed renderer. Gated on the LibreScienceTools extension
 * (the `action=addspecialcontent` / `action=embed` modules live there).
 */
export const contentPack: ExtensionPack = {
	id: 'content',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [contentAdd, contentGetEmbed],
	errorCodes: {
		// Shared with the WikibaseCitation API (ApiCitation returns the same
		// code); declared here once so no other pack claims it.
		invalidentity: 'invalid_input',
	},
};
