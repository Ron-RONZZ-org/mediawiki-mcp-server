import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData } from '../../../helpers/structuredResult.ts';
import { clearVocabularyCache } from '../../../../src/wikis/extensions/libresciencetools/vocabulary.ts';
import { entityDescribeType } from '../../../../src/tools/extensions/entity/entity-describe-type.ts';
import { vocabularyRequestResponse } from '../../../wikis/extensions/libresciencetools/vocabFixture.ts';

function contextWith() {
	const mock = createMockMwn({
		request: vi.fn((params: { action?: string }) => {
			if (params.action === 'addsource-fields') {
				return Promise.resolve({
					sourcefields: {
						classes: [
							{
								classKey: 'book',
								label: 'book',
								classItemId: 'Q9',
								parentClass: null,
								fields: [
									'title',
									'description',
									'authors',
									'publisher',
									'pages',
									'year',
									'isbn',
									'accessUrl',
									'wikidataId',
								],
								requiredOnCreate: ['title', 'authors'],
							},
							{
								classKey: 'webpage',
								label: 'web page',
								classItemId: 'Q339',
								parentClass: 'website',
								fields: ['title', 'description', 'authors', 'url', 'year', 'parent', 'wikidataId'],
								requiredOnCreate: ['title', 'authors', 'parent'],
							},
						],
						propertyIds: {
							instanceOf: 'P1',
							provenance: { attributedTo: 'P6', sourceUrl: 'P7', date: 'P8', source: 'P28' },
							citationMetadata: { publisher: 'P54', journal: 'P57' },
							sourceProperties: { partOf: 'P44', url: 'P48', duration: 'P45' },
							externalIds: { isbn13: 'P17', doi: 'P16', wikidataId: 'P12' },
						},
					},
				});
			}
			if (params.action === 'imagefacts-fields') {
				return Promise.resolve({
					imagefactsfields: {
						instanceOf: 'P1',
						imageClasses: { image: 'Q488' },
						imageProperties: {
							image: 'P32',
							license: 'P34',
							imageAuthor: 'P61',
							imageLicenseInfo: 'P62',
						},
						provenance: { sourceUrl: 'P7' },
						licenses: { 'CC0 1.0': 'Q318', 'CC BY-SA 4.0': 'Q130' },
					},
				});
			}
			if (params.action === 'addspecialcontent-fields') {
				return Promise.resolve({
					contentfields: {
						kinds: [
							{
								kind: 'quotation',
								classItemId: 'Q2',
								payloadPropertyId: 'P2',
								fields: [
									'label',
									'content',
									'labelLanguage',
									'language',
									'attributedTo',
									'source',
									'sourceUrl',
									'date',
								],
								requiredOnCreate: ['label', 'content', 'attributedTo'],
							},
							{
								kind: 'math',
								classItemId: 'Q4',
								payloadPropertyId: 'P4',
								fields: [
									'label',
									'content',
									'labelLanguage',
									'describes',
									'attributedTo',
									'source',
									'sourceUrl',
									'date',
								],
								requiredOnCreate: ['label', 'content'],
							},
							{
								kind: 'code-snippet',
								classItemId: 'Q3',
								payloadPropertyId: 'P3',
								fields: [
									'label',
									'content',
									'labelLanguage',
									'programmingLanguage',
									'implementationOf',
									'attributedTo',
									'source',
									'sourceUrl',
									'date',
								],
								requiredOnCreate: ['label', 'content'],
							},
						],
						propertyIds: {
							instanceOf: 'P1',
							payloadProperties: { quotation: 'P2', code: 'P3', math: 'P4' },
							programmingLanguage: 'P5',
							describes: 'P29',
							implementationOf: 'P30',
							provenance: { attributedTo: 'P6', sourceUrl: 'P7', date: 'P8', source: 'P28' },
						},
					},
				});
			}
			if (params.action === 'addsemanticentity-fields') {
				return Promise.resolve({
					semanticfields: {
						kinds: [
							{
								kind: 'person',
								fields: ['givenName', 'familyName', 'description', 'dateOfBirth', 'orcid'],
								requiredOnCreate: ['givenName', 'familyName'],
							},
							{
								kind: 'software',
								fields: ['label', 'developer', 'license'],
								requiredOnCreate: ['label'],
							},
							{
								kind: 'collective',
								fields: ['label', 'collectiveClass'],
								requiredOnCreate: ['label'],
							},
							{
								kind: 'fictional-character',
								fields: ['givenName', 'familyName', 'presentInWork'],
								requiredOnCreate: ['givenName', 'familyName'],
							},
							{
								kind: 'other',
								fields: ['label', 'instanceOf'],
								requiredOnCreate: ['label', 'instanceOf'],
							},
						],
						propertyIds: {
							instanceOf: 'P1',
							programmingLanguage: 'P5',
							personProperties: { dateOfBirth: 'P50', officialWebsite: 'P36' },
							fossProperties: { developer: 'P33', license: 'P34' },
							collectiveProperties: { parentOrganization: 'P60' },
							fictionalCharacter: { appearsIn: 'P59' },
							externalIds: { orcid: 'P13' },
						},
					},
				});
			}
			return Promise.resolve(vocabularyRequestResponse());
		}),
	});
	return fakeContext({ mwn: async () => mock as never });
}

beforeEach(() => {
	clearVocabularyCache();
});

describe('entity-describe-type', () => {
	it('reports the resolved property IDs and both flow families', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(toolArgs(entityDescribeType, {}), ctx);

		const data = assertStructuredData(result);
		expect(data.propertyIds.instanceOf).toBe('P1');
		expect(data.propertyIds.provenance).toEqual({
			attributedTo: 'P6',
			sourceUrl: 'P7',
			date: 'P8',
			source: 'P28',
		});
		expect(data.specialContent.flows.map((f: { kind: string }) => f.kind)).toEqual([
			'quotation',
			'math',
			'code-snippet',
		]);
		expect(data.specialContent.flows[0].payloadProperty).toEqual({
			id: 'P2',
			datatype: 'monolingualtext',
		});
		const book = data.citationSource.classes.find(
			(c: { classKey: string }) => c.classKey === 'book',
		);
		expect(book.classItemId).toBe('Q9');
		expect(book.fields).toContain('authors');
		expect(
			data.citationSource.classes.find((c: { classKey: string }) => c.classKey === 'webpage')
				.parentClass,
		).toBe('website');
		expect(
			data.citationSource.classes.find((c: { classKey: string }) => c.classKey === 'webpage')
				.requiredOnCreate,
		).toContain('parent');
		// The source contract comes from the wiki's own endpoint.
		expect(data.propertyIds.citationMetadata).toEqual({ publisher: 'P54', journal: 'P57' });
	});

	it('reports the semantic-entity kinds and their fields', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(
			toolArgs(entityDescribeType, { kind: 'semantic-entity' }),
			ctx,
		);

		const data = assertStructuredData(result);
		const kinds = data.semanticEntity.kinds.map((k: { kind: string }) => k.kind);
		expect(kinds).toEqual(['person', 'software', 'collective', 'fictional-character', 'other']);
		const person = data.semanticEntity.kinds.find((k: { kind: string }) => k.kind === 'person');
		expect(person.fields).toContain('orcid');
		expect(person.requiredOnCreate).toEqual(['givenName', 'familyName']);
		expect(data.propertyIds.personProperties.dateOfBirth).toBe('P50');
		expect(data.propertyIds.fossProperties.developer).toBe('P33');
		expect(data.citationSource).toBeUndefined();
		expect(data.specialContent).toBeUndefined();
	});

	it('narrows to one family with kind', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(
			toolArgs(entityDescribeType, { kind: 'special-content' }),
			ctx,
		);

		const data = assertStructuredData(result);
		expect(data.specialContent).toBeDefined();
		expect(data.citationSource).toBeUndefined();
	});

	it('is annotated as read-only', () => {
		expect(entityDescribeType.annotations.readOnlyHint).toBe(true);
	});

	it('reports the image-facts vocabulary and the license label map', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(
			toolArgs(entityDescribeType, { kind: 'image-facts' }),
			ctx,
		);

		const data = assertStructuredData(result);
		expect(data.imageFacts.imageClasses.image).toBe('Q488');
		expect(data.imageFacts.imageProperties).toEqual({
			image: 'P32',
			license: 'P34',
			imageAuthor: 'P61',
			imageLicenseInfo: 'P62',
		});
		expect(data.imageFacts.provenance.sourceUrl).toBe('P7');
		expect(data.imageFacts.licenses['CC0 1.0']).toBe('Q318');
		expect(data.specialContent).toBeUndefined();
		expect(data.citationSource).toBeUndefined();
		expect(data.semanticEntity).toBeUndefined();
	});

	it('reports the contract-driven animation flow and its fields', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(
			toolArgs(entityDescribeType, { kind: 'animation' }),
			ctx,
		);

		const data = assertStructuredData(result);
		expect(data.animation.fields.map((f: { name: string }) => f.name)).toEqual(
			expect.arrayContaining(['page', 'content', 'attributedTo', 'license']),
		);
		expect(data.animation.requiredOnCreate).toEqual(expect.arrayContaining(['page', 'content']));
		expect(data.specialContent).toBeUndefined();
		expect(data.semanticEntity).toBeUndefined();
	});

	it('reports the lego contract flow too', async () => {
		const ctx = contextWith();

		const result = await entityDescribeType.handle(
			toolArgs(entityDescribeType, { kind: 'lego' }),
			ctx,
		);

		const data = assertStructuredData(result);
		expect(data.lego.fields.map((f: { name: string }) => f.name)).toEqual(
			expect.arrayContaining(['page', 'manual']),
		);
	});
});
