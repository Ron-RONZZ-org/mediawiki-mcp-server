import type { ExtensionPack } from '../types.ts';
import { legoPublish } from './lego-publish.ts';
import { legoManualUpdate } from './lego-manual-update.ts';

/**
 * LEGO set publication tools. The LEGO extension owns action=addlego and the
 * Lego: page-entity kind; the generic page/item/manual machinery lives in
 * EmbeddableContent + RawHtmlSandboxRenderer.
 */
export const legoPack: ExtensionPack = {
	id: 'lego',
	extensionNames: ['Lego'],
	tools: [legoPublish, legoManualUpdate],
};
