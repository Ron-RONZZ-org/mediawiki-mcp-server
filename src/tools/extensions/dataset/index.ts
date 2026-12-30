import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { datasetUpsert } from './dataset-upsert.ts';
import { datasetQuery } from './dataset-query.ts';
import { datasetStatus } from './dataset-status.ts';

/**
 * The curated-dataset pack: validate/apply a manifest through the wiki's
 * `action=datasetupsert`, poll the apply run and read the curated rows.
 */
export const datasetPack: ExtensionPack = {
	id: 'dataset',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [datasetUpsert, datasetQuery, datasetStatus],
	errorCodes: {
		'manifest-invalid': 'invalid_input',
		'referential-integrity': 'invalid_input',
		'pdf-provenance': 'invalid_input',
		'page-conflict': 'conflict',
		'page-too-large': 'invalid_input',
		'schema-mismatch': 'upstream_failure',
		'store-error': 'upstream_failure',
		'wikibase-write': 'upstream_failure',
		'size-limit': 'invalid_input',
	},
};
