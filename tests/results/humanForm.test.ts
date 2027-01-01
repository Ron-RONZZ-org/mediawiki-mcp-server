import { describe, it, expect } from 'vitest';
import {
	renderOutlineLines,
	toSectionRefs,
	formatBytes,
	type SectionRef,
	type CommentedSectionRef,
} from '../../src/results/sectionRef.ts';
import { humanizePayload } from '../../src/results/humanForm.ts';
import { structuredResult } from '../../src/results/response.ts';
import { toOutlineLines, type SectionEntry } from '../../src/services/sectionService.ts';

const ENTRIES: SectionEntry[] = [
	{ index: '1', level: 2, line: 'History', editable: true, byteOffset: 100 },
	{ index: '2', level: 2, line: 'Geography', editable: true, byteOffset: 2100 },
];

describe('sectionRef', () => {
	it('builds lead + editable sections with sizes from the byte offsets', () => {
		expect(toSectionRefs(ENTRIES, 5000)).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: 100 },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: 2000 },
			{ section: '2', heading: 'Geography', level: 2, editable: true, bytes: 2900 },
		]);
	});

	it('leaves sizes null when no total size is known', () => {
		expect(toSectionRefs(ENTRIES)).toEqual([
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: null },
			{ section: '2', heading: 'Geography', level: 2, editable: true, bytes: null },
		]);
	});

	it('leaves transcluded headings out of the outline', () => {
		const refs = toSectionRefs([
			{ index: 'T-1', level: 2, line: 'From template', editable: false },
			{ index: '1', level: 2, line: 'History', editable: true },
		]);
		expect(refs.map((r) => r.section)).toEqual(['0', '1']);
	});

	it('renders the legacy outline lines byte-identically to toOutlineLines', () => {
		const refs = toSectionRefs(ENTRIES, 5000);
		expect(toOutlineLines(ENTRIES, 5000)).toEqual([
			`0 (Lead) — ${formatBytes(100)}`,
			'1 (History) — 2.0 KB',
			'2 (Geography) — 2.8 KB',
		]);
		expect(renderOutlineLines(refs)).toEqual(toOutlineLines(ENTRIES, 5000));
	});

	it('appends comment counts when asked', () => {
		const refs: CommentedSectionRef[] = [
			{ section: '0', heading: null, level: 0, editable: true, bytes: null, comments: 1 },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: 512, comments: 2 },
		];
		expect(renderOutlineLines(refs, { comments: true })).toEqual([
			'0 (Lead) — 1 comment',
			'1 (History) — 512 B — 2 comments',
		]);
	});
});

describe('humanizePayload', () => {
	const payload = {
		title: 'Foo',
		sections: [
			{ section: '0', heading: null, level: 0, editable: true, bytes: null },
			{ section: '1', heading: 'History', level: 2, editable: true, bytes: 512 },
		],
		truncation: {
			reason: 'content-truncated',
			sections: [{ section: '2', heading: 'Origins', level: 3, editable: true, bytes: null }],
		},
	};

	it('renders section-ref arrays as legacy outline lines and leaves the rest', () => {
		expect(humanizePayload(payload)).toEqual({
			title: 'Foo',
			sections: ['0 (Lead)', '1 (History) — 512 B'],
			truncation: {
				reason: 'content-truncated',
				sections: ['2 (Origins)'],
			},
		});
	});

	it('adds the comment-count suffix for commented section refs', () => {
		expect(
			humanizePayload({
				outline: [
					{ section: '1', heading: 'History', level: 2, editable: true, bytes: 512, comments: 2 },
				],
			}),
		).toEqual({ outline: ['1 (History) — 512 B — 2 comments'] });
	});

	it('passes arrays of non-section objects and empty arrays through', () => {
		expect(humanizePayload({ sections: [], items: [{ section: 'x' }] })).toEqual({
			sections: [],
			items: [{ section: 'x' }],
		});
	});
});

describe('structuredResult humanForm', () => {
	const sections: SectionRef[] = [
		{ section: '0', heading: null, level: 0, editable: true, bytes: null },
		{ section: '1', heading: 'History', level: 2, editable: true, bytes: 512 },
	];

	it('keeps structured sections by default', () => {
		const result = structuredResult({ sections }, false);
		expect((result.structuredContent as { sections: SectionRef[] }).sections).toEqual(sections);
	});

	it('restores the legacy outline strings when humanForm is true', () => {
		const result = structuredResult({ sections }, true);
		expect((result.structuredContent as { sections: string[] }).sections).toEqual([
			'0 (Lead)',
			'1 (History) — 512 B',
		]);
		const text = (result.content![0] as { text: string }).text;
		expect(text).toContain('- 1 (History) — 512 B');
	});
});
