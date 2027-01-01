import { describe, it, expect } from 'vitest';
import {
	EXPORT_SLUG_MAX_LENGTH,
	exportFileNames,
	exportSlug,
	outlineFileText,
} from '../../src/services/pageExport.ts';

describe('exportSlug', () => {
	it('keeps letters, digits, dots, underscores and hyphens', () => {
		expect(exportSlug('LibreScience.org')).toBe('LibreScience.org');
		expect(exportSlug('page_name-2')).toBe('page_name-2');
	});

	it('turns title separators and spaces into hyphens', () => {
		expect(exportSlug('RonzzIT:Runbook/Wikibase')).toBe('RonzzIT-Runbook-Wikibase');
		expect(exportSlug('An Example Page')).toBe('An-Example-Page');
		expect(exportSlug('A/B:C')).toBe('A-B-C');
	});

	it('never produces a path separator', () => {
		const slug = exportSlug('../../etc/passwd');
		expect(slug).not.toContain('/');
		expect(slug).not.toContain('..');
	});

	it('keeps non-Latin letters', () => {
		expect(exportSlug('Étude sur les données')).toBe('Étude-sur-les-données');
	});

	it('falls back to "page" for an empty slug', () => {
		expect(exportSlug('')).toBe('page');
		expect(exportSlug('///')).toBe('page');
	});

	it('caps the length in code points without cutting a character in half', () => {
		const slug = exportSlug('a'.repeat(EXPORT_SLUG_MAX_LENGTH + 50));
		expect(slug.length).toBe(EXPORT_SLUG_MAX_LENGTH);
	});
});

describe('exportFileNames', () => {
	const base = { title: 'Test Page', revisionId: 42, siteLabel: 'LibreScience.org' };

	it('names the outline and source files for content="source"', () => {
		expect(exportFileNames({ ...base, content: 'source' })).toEqual({
			outline: 'Test-Page-42-LibreScience.org-OUTLINE.wiki',
			source: 'Test-Page-42-LibreScience.org-SOURCE.wiki',
		});
	});

	it('names the outline and rendered HTML files for content="html"', () => {
		expect(exportFileNames({ ...base, content: 'html' })).toEqual({
			outline: 'Test-Page-42-LibreScience.org-OUTLINE.wiki',
			html: 'Test-Page-42-LibreScience.org-RENDERED-CONTENT.html',
		});
	});

	it('names all three files for content="both"', () => {
		expect(exportFileNames({ ...base, content: 'both' })).toEqual({
			outline: 'Test-Page-42-LibreScience.org-OUTLINE.wiki',
			source: 'Test-Page-42-LibreScience.org-SOURCE.wiki',
			html: 'Test-Page-42-LibreScience.org-RENDERED-CONTENT.html',
		});
	});
});

describe('outlineFileText', () => {
	it('writes a header comment followed by the numbered section outline', () => {
		const text = outlineFileText({
			title: 'Test Page',
			revisionId: 42,
			url: 'https://wiki.example/wiki/Test_Page',
			entries: [
				{ index: '1', level: 2, line: 'History', editable: true, byteOffset: 10 },
				{ index: '2', level: 2, line: 'Geography', editable: true, byteOffset: 20 },
			],
			totalBytes: 30,
		});

		expect(text).toBe(
			'<!-- Section outline of "Test Page" (revision 42): ' +
				'https://wiki.example/wiki/Test_Page -->\n' +
				'0 (Lead) — 10 B\n' +
				'1 (History) — 10 B\n' +
				'2 (Geography) — 10 B\n',
		);
	});

	it('keeps the comment closed when the title holds "-->"', () => {
		const text = outlineFileText({
			title: 'Page --> evil',
			revisionId: 1,
			url: 'https://wiki.example/wiki/Page',
			entries: [],
		});

		const header = text.split('\n')[0];
		expect(header.endsWith('-->')).toBe(true);
		expect(header.slice(0, -3)).not.toContain('-->');
	});
});
