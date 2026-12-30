import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { llmContextGet } from './llm-context-get.ts';

/**
 * The LLM-context pack: the self-service expanded page wikitext / Source
 * canonical text, the same content the wiki's "Copy LLM context" links serve,
 * through `action=llmcontext` under the session's read rights.
 */
export const llmContextPack: ExtensionPack = {
	id: 'llm-context',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [llmContextGet],
	errorCodes: {
		'llmcontext-invalid-target': 'invalid_input',
		'llmcontext-invalid-range': 'invalid_input',
		'llmcontext-both-ranges': 'invalid_input',
		'llmcontext-page-out-of-range': 'invalid_input',
		'llmcontext-section-out-of-range': 'invalid_input',
		'llmcontext-page-order': 'invalid_input',
		'llmcontext-section-order': 'invalid_input',
		'llmcontext-range-not-applicable': 'invalid_input',
		'llmcontext-unsupported': 'invalid_input',
		'llmcontext-not-found': 'not_found',
		'llmcontext-invalid-item': 'not_found',
		'llmcontext-no-companion': 'not_found',
		'llmcontext-invalid-file': 'not_found',
		'llmcontext-missing-text': 'not_found',
		'llmcontext-login-required': 'permission_denied',
		'llmcontext-forbidden': 'permission_denied',
	},
};
