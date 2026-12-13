import { describe, it, expect } from 'vitest';
import { versionedFileUrl } from '../../src/tools/fileContent.ts';

describe('versionedFileUrl', () => {
	it('appends the compact upload timestamp MediaWiki uses for files', () => {
		expect(versionedFileUrl('https://test.wiki/images/a.svg', '2026-12-13T10:00:33Z')).toBe(
			'https://test.wiki/images/a.svg?_=20261213100033',
		);
	});

	it('preserves an existing query and the fragment', () => {
		expect(
			versionedFileUrl('https://test.wiki/images/a.svg?x=1#frag', '2026-12-13T10:00:33Z'),
		).toBe('https://test.wiki/images/a.svg?x=1&_=20261213100033#frag');
	});

	it('leaves the URL untouched without a usable timestamp', () => {
		const url = 'https://test.wiki/images/a.svg';
		expect(versionedFileUrl(url, undefined)).toBe(url);
		expect(versionedFileUrl(url, 'not-a-timestamp')).toBe(url);
	});
});
