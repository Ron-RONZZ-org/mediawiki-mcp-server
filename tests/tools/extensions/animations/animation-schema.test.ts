import { describe, it, expect, afterEach } from 'vitest';
import {
	clearContractCacheForTests,
	seedContractForTests,
} from '../../../../src/wikis/extensions/libresciencetools/fieldContract.ts';
import { TEST_FIELD_CONTRACT } from '../../../fixtures/field-contract.ts';
import { createAnimation } from '../../../../src/tools/extensions/animations/create-animation.ts';
import { updateAnimation } from '../../../../src/tools/extensions/animations/update-animation.ts';
import { createGeogebra } from '../../../../src/tools/extensions/geogebra/create-geogebra.ts';
import { updateGeogebra } from '../../../../src/tools/extensions/geogebra/update-geogebra.ts';

function schemaOf(tool: { jsonSchema?: () => Record<string, unknown> }): {
	properties: Record<string, unknown>;
	required?: string[];
} {
	const schema = tool.jsonSchema?.() as
		| { properties?: Record<string, unknown>; required?: string[] }
		| undefined;
	return { properties: schema?.properties ?? {}, required: schema?.required };
}

const WIKI_KEYS = ['test-wiki', 'wiki-key', 'fr.wikipedia.org', 'de.wikipedia.org'];

afterEach(() => {
	for (const wikiKey of WIKI_KEYS) {
		seedContractForTests(wikiKey, TEST_FIELD_CONTRACT);
	}
});

describe('animation/geogebra tool schemas', () => {
	it('still advertise page, content and sourcePath when no contract is cached', () => {
		clearContractCacheForTests();

		for (const tool of [createAnimation, createGeogebra]) {
			const { properties, required } = schemaOf(tool);
			expect(properties).toHaveProperty('page');
			expect(properties).toHaveProperty('content');
			expect(properties).toHaveProperty('sourcePath');
			expect(required).toContain('page');
		}
		for (const tool of [updateAnimation, updateGeogebra]) {
			const { properties, required } = schemaOf(tool);
			expect(properties).toHaveProperty('page');
			expect(properties).toHaveProperty('content');
			expect(properties).toHaveProperty('sourcePath');
			expect(required).toContain('page');
			expect(required).not.toContain('content');
		}
	});

	it('refers page and content to the contract definitions once the cache is warm', () => {
		const { properties } = schemaOf(createAnimation);

		expect(properties.page).toMatchObject({ $ref: '#/$defs/page' });
		expect(properties.content).toMatchObject({ $ref: '#/$defs/content' });
	});
});
