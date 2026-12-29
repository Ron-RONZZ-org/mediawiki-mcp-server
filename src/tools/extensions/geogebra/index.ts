import type { ExtensionPack } from '../types.ts';
import { createGeogebra } from './create-geogebra.ts';
import { updateGeogebra } from './update-geogebra.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';

/**
 * GeoGebra: page tools. The page and its item facts are written by the wiki's
 * generic `action=addmediainfo` module (LibreScienceTools); the GeoGebra
 * extension registers the namespace. The pack is gated on LibreScienceTools
 * (the API) and on the GeoGebra extension (the namespace).
 */
export const geogebraPack: ExtensionPack = {
	id: 'geogebra',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [createGeogebra, updateGeogebra],
	wikiGate: {
		tools: ['geogebra-create', 'geogebra-update'],
		isSatisfied: (identity) => identity.extensions.has('GeoGebra'),
		refusal: (wikiKey) =>
			`The GeoGebra extension is not installed on wiki "${wikiKey}". Use list-wikis to see which wikis support it.`,
	},
};
