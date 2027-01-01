import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { contentAdd } from './content-add.ts';
import { contentLint } from './content-lint.ts';
import { contentGetEmbed } from './content-get-embed.ts';

/**
 * The content pack: quotation, mathematical-expression and code-snippet item
 * creation, the embed renderer and the wikitext content lint. Gated on the LibreScienceTools extension
 * (the `action=addspecialcontent` / `action=embed` modules live there).
 */
export const contentPack: ExtensionPack = {
	id: 'content',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [contentAdd, contentGetEmbed, contentLint],
	errorCodes: {
		// Shared with the WikibaseCitation API (ApiCitation returns the same
		// code); declared here once so no other pack claims it.
		invalidentity: 'invalid_input',
		'wbcontentlint-oneof': 'invalid_input',
		'wbcontentlint-missingtitle': 'not_found',
		'wbcontentlint-notwikitext': 'invalid_input',
		'wbcontentlint-nosuchrev': 'not_found',
	},
};
