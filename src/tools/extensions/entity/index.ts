import type { ExtensionPack } from '../types.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';
import { entityAdd } from './entity-add.ts';
import { entityDescribeType } from './entity-describe-type.ts';

/**
 * The entity pack: semantic-entity creation (person, agent, software,
 * collective, fictional character) and the field-table/vocabulary discovery
 * tool shared by the add flows.
 */
export const entityPack: ExtensionPack = {
	id: 'entity',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [entityAdd, entityDescribeType],
};
