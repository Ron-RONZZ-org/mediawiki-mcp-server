import type { ExtensionPack } from '../types.ts';
import { createAnimation } from './create-animation.ts';
import { updateAnimation } from './update-animation.ts';

/**
 * Animation: page tools. The Animations extension renders/serves the page;
 * the item and its authorship facts — and the action=addanimation module
 * these tools call — live in EmbeddableContent. The pack is therefore gated
 * on EmbeddableContent (the required API); the Animation: namespace is
 * registered by the Animations extension on the same instances.
 */
export const animationsPack: ExtensionPack = {
	id: 'animation',
	extensionNames: ['EmbeddableContent'],
	tools: [createAnimation, updateAnimation],
};
