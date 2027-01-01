import { describe, it, expect } from 'vitest';
import {
	findHeadings,
	findHtmlComments,
	placeHtmlComments,
} from '../../src/services/htmlComments.ts';
import type { SectionEntry } from '../../src/services/sectionService.ts';

describe('findHtmlComments', () => {
	it('finds comments in source order with markers stripped and lines counted', () => {
		const source = [
			'Lead text <!-- first advice -->',
			'',
			'== History ==',
			'Body.',
			'<!-- fix: cite source',
			'  second line -->',
		].join('\n');

		const first = source.indexOf('<!-- first advice -->');
		const second = source.indexOf('<!-- fix: cite source');
		expect(findHtmlComments(source)).toEqual([
			{ start: first, end: first + '<!-- first advice -->'.length, text: 'first advice', line: 1 },
			{
				start: second,
				end: second + '<!-- fix: cite source\n  second line -->'.length,
				text: 'fix: cite source\n  second line',
				line: 5,
			},
		]);
	});

	it('runs an unclosed comment to the end of the source', () => {
		const source = 'text <!-- never closed\nmore text';
		const [comment] = findHtmlComments(source);
		expect(comment.text).toBe('never closed\nmore text');
		expect(comment.end).toBe(source.length);
	});

	it('skips <!-- inside literal parser tags', () => {
		const source = [
			'<nowiki><!-- not a comment --></nowiki>',
			'<pre><!-- also not --></pre>',
			'<syntaxhighlight lang="js"><!-- not comment --></syntaxhighlight>',
			'<code><!-- nope --></code>',
			'<!-- real -->',
		].join('\n');

		expect(findHtmlComments(source).map((c) => c.text)).toEqual(['real']);
	});

	it('is case-insensitive about literal tag names and handles attributes', () => {
		const source =
			'<syntaxhighlight lang="python"><!-- x --></syntaxhighlight>\n' +
			'<PRE class="a"><!-- y --></PRE>\n' +
			'<!-- z -->';
		expect(findHtmlComments(source).map((c) => c.text)).toEqual(['z']);
	});

	it('returns nothing when the source has no comments', () => {
		expect(findHtmlComments('== History ==\nBody.')).toEqual([]);
	});
});

describe('findHeadings', () => {
	it('finds heading levels and ignores headings inside comments or literal tags', () => {
		const source = [
			'Lead text',
			'== History ==',
			'<!-- == Hidden == -->',
			'<nowiki>== Also hidden ==</nowiki>',
			'=== Origins ===',
			'== Geography ==',
		].join('\n');

		expect(findHeadings(source)).toEqual([
			{ offset: source.indexOf('== History'), level: 2, heading: 'History', line: 2 },
			{ offset: source.indexOf('=== Origins'), level: 3, heading: 'Origins', line: 5 },
			{ offset: source.indexOf('== Geography'), level: 2, heading: 'Geography', line: 6 },
		]);
	});

	it('handles CRLF line endings', () => {
		const source = 'Lead\r\n== History ==\r\nBody\r\n';
		expect(findHeadings(source).map((h) => h.heading)).toEqual(['History']);
	});
});

describe('placeHtmlComments', () => {
	const source = [
		'Lead <!-- lead advice -->',
		'',
		'== History ==',
		'Body <!-- history one -->',
		'<!-- history two -->',
		'',
		'== Notes ==',
		'None here.',
	].join('\n');

	const comments = findHtmlComments(source);
	const entries: SectionEntry[] = [
		{
			index: '1',
			level: 2,
			line: 'History',
			editable: true,
			byteOffset: source.indexOf('== History'),
		},
		{
			index: '2',
			level: 2,
			line: 'Notes',
			editable: true,
			byteOffset: source.indexOf('== Notes'),
		},
	];

	it('attributes each comment to its section using the API section list', () => {
		const report = placeHtmlComments({
			source,
			totalBytes: Buffer.byteLength(source, 'utf8'),
			comments,
			sectionEntries: entries,
		});

		expect(report.approximate).toBe(false);
		expect(report.warning).toBeUndefined();
		expect(report.commentCount).toBe(3);
		expect(report.comments.map((c) => [c.section, c.heading, c.text])).toEqual([
			['0', null, 'lead advice'],
			['1', 'History', 'history one'],
			['1', 'History', 'history two'],
		]);
		expect(report.comments[0].line).toBe(1);
		expect(report.comments[1].line).toBe(4);
	});

	it('lists only the sections that carry comments, with their counts', () => {
		const report = placeHtmlComments({
			source,
			totalBytes: Buffer.byteLength(source, 'utf8'),
			comments,
			sectionEntries: entries,
		});

		expect(report.outline.map((ref) => [ref.section, ref.heading, ref.comments])).toEqual([
			['0', null, 1],
			['1', 'History', 2],
		]);
		expect(report.outline.every((ref) => typeof ref.bytes === 'number')).toBe(true);
	});

	it('falls back to a source-scan numbering and warns when the API list differs', () => {
		const report = placeHtmlComments({
			source,
			totalBytes: Buffer.byteLength(source, 'utf8'),
			comments,
			// The wiki's parse reports no sections (as if template-generated
			// headings shifted its numbering off the source scan).
			sectionEntries: [],
		});

		expect(report.approximate).toBe(true);
		expect(report.warning).toContain('Section numbers come from the page source headings');
		expect(report.comments.map((c) => c.section)).toEqual(['0', '1', '1']);
		expect(report.outline.map((ref) => [ref.section, ref.comments])).toEqual([
			['0', 1],
			['1', 2],
		]);
	});

	it('reports no outline entries when the page has no comments', () => {
		const report = placeHtmlComments({
			source: '== History ==\nBody.',
			totalBytes: 18,
			comments: [],
			sectionEntries: entries,
		});
		expect(report.commentCount).toBe(0);
		expect(report.outline).toEqual([]);
		expect(report.comments).toEqual([]);
	});
});
