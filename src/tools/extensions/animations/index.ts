import type { ExtensionPack } from '../types.ts';
import { createAnimation } from './create-animation.ts';
import { updateAnimation } from './update-animation.ts';
import {
	animationTestGet,
	animationTestRemove,
	animationTestRun,
	animationTestSet,
} from './animation-test.ts';
import { LIBRESCIENCETOOLS_EXTENSION_NAMES } from '../../../wikis/extensions/libresciencetools/constant.ts';

/**
 * Animation: page tools. The Animations extension renders/serves the page;
 * the item and its authorship facts — and the action=addanimation module
 * these tools call — live in LibreScienceTools. The pack is therefore gated
 * on LibreScienceTools (the required API); the Animation: namespace is
 * registered by the Animations extension on the same instances.
 */
export const animationsPack: ExtensionPack = {
	id: 'animation',
	extensionNames: LIBRESCIENCETOOLS_EXTENSION_NAMES,
	tools: [
		createAnimation,
		updateAnimation,
		animationTestGet,
		animationTestSet,
		animationTestRemove,
		animationTestRun,
	],
};
