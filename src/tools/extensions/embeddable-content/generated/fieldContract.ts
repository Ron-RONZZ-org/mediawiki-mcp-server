// AUTO-GENERATED — do not edit by hand.
//
// Source: contract/field-contract.json, emitted by the ronzz-wikibase
// EmbeddableContent extension (maintenance/emitFieldContract.php). The wiki's
// Flow/*FieldMap classes are the single authoring source; this file is a
// projection of the contract they publish.
//
// Regenerate: npm run gen:field-contract
//
// Each add tool declares its field validators as
// `satisfies Record<<Field>, z.ZodTypeAny>`, so adding, renaming or removing a
// contract field fails compilation until the tool and the generator's
// EXCLUDED map are brought in step — the drift guard.

export const SPECIAL_CONTENT_KINDS = ['quotation', 'math', 'code-snippet'] as const;
export type SpecialContentKind = (typeof SPECIAL_CONTENT_KINDS)[number];

export const SPECIAL_CONTENT_FIELD_NAMES = [
	'label',
	'content',
	'labelLanguage',
	'language',
	'translations',
	'attributedTo',
	'source',
	'sourceUrl',
	'date',
	'note',
	'preNote',
	'contentIsWikitext',
	'describes',
	'programmingLanguage',
	'implementationOf',
] as const;
export type SpecialContentField = (typeof SPECIAL_CONTENT_FIELD_NAMES)[number];

export const SOURCE_CLASS_KEYS = [
	'book',
	'scholarly-article',
	'website',
	'webpage',
	'song',
	'film',
	'video',
	'youtube-channel',
	'youtube-video',
	'book-excerpt',
	'newspaper-article',
	'magazine-article',
	'conference-paper',
	'report',
	'document',
	'thesis',
	'manuscript',
	'patent',
	'legal-case',
	'legislation',
	'bill',
	'treaty',
	'interview',
	'map',
	'presentation',
	'dataset',
	'transcript',
	'text',
	'law',
] as const;
export type SourceClassKey = (typeof SOURCE_CLASS_KEYS)[number];

export const SOURCE_FIELD_NAMES = [
	'title',
	'description',
	'language',
	'additionalLanguages',
	'otherLanguage',
	'labelLanguage',
	'authors',
	'publisher',
	'pages',
	'year',
	'isbn',
	'accessUrl',
	'wikidataId',
	'bookSummary',
	'accessFile',
	'journal',
	'volume',
	'issue',
	'doi',
	'openalexWorkId',
	'pubmedId',
	'abstract',
	'url',
	'parent',
	'duration',
	'youtubeChannelId',
	'youtubeVideoId',
	'chapters',
	'reportNumber',
	'patentNumber',
	'court',
	'territorialJurisdiction',
	'territorialJurisdictionLabel',
	'caseNumber',
	'international',
	'legislationNumber',
	'referenceCode',
	'content',
	'translations',
] as const;
export type SourceField = (typeof SOURCE_FIELD_NAMES)[number];

export const SEMANTIC_ENTITY_KINDS = [
	'person',
	'agent',
	'software',
	'collective',
	'fictional-character',
	'lego-set',
	'other',
] as const;
export type SemanticEntityKind = (typeof SEMANTIC_ENTITY_KINDS)[number];

export const SEMANTIC_ENTITY_FIELD_NAMES = [
	'givenName',
	'familyName',
	'description',
	'labelLanguage',
	'dateOfBirth',
	'placeOfBirth',
	'dateOfDeath',
	'placeOfDeath',
	'orcid',
	'viafId',
	'isni',
	'wikidataId',
	'openalexAuthorId',
	'officialWebsite',
	'affiliatedWith',
	'label',
	'alias',
	'developer',
	'license',
	'programmingLanguage',
	'operatingSystem',
	'userInterface',
	'hasUse',
	'sourceCodeRepository',
	'documentationUrl',
	'collectiveClass',
	'parentOrganization',
	'members',
	'presentInWork',
	'designer',
	'pieces',
	'brickSystem',
	'intendedAge',
	'setNumber',
	'modelFile',
	'designPackage',
	'image',
	'licenseInfo',
	'year',
	'sourceUrl',
	'instanceOf',
] as const;
export type SemanticEntityField = (typeof SEMANTIC_ENTITY_FIELD_NAMES)[number];

export const ANIMATION_FIELD_NAMES = [
	'page',
	'content',
	'description',
	'attributedTo',
	'author',
	'source',
	'sourceUrl',
	'year',
	'license',
	'licenseInfo',
	'topic',
] as const;
export type AnimationField = (typeof ANIMATION_FIELD_NAMES)[number];

export const ANIMATION_CLEARABLE_FIELDS = [
	'attributedTo',
	'author',
	'source',
	'sourceUrl',
	'year',
	'license',
	'licenseInfo',
	'topic',
] as const;
export type AnimationClearableField = (typeof ANIMATION_CLEARABLE_FIELDS)[number];

export const LEGO_FIELD_NAMES = [
	'page',
	'manual',
	'description',
	'designer',
	'pieces',
	'brickSystem',
	'intendedAge',
	'setNumber',
	'modelFile',
	'designPackage',
	'image',
	'license',
	'licenseInfo',
	'year',
	'sourceUrl',
	'manualPdf',
	'language',
] as const;
export type LegoField = (typeof LEGO_FIELD_NAMES)[number];

export const LEGO_CLEARABLE_FIELDS = [
	'designer',
	'pieces',
	'brickSystem',
	'intendedAge',
	'setNumber',
	'modelFile',
	'designPackage',
	'image',
	'license',
	'licenseInfo',
	'year',
	'sourceUrl',
	'manualPdf',
	'language',
] as const;
export type LegoClearableField = (typeof LEGO_CLEARABLE_FIELDS)[number];
