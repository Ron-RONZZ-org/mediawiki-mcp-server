import type { CommentedSectionRef, SectionRef } from '../results/sectionRef.ts';
import { toSectionRefs } from '../results/sectionRef.ts';
import type { SectionEntry } from './sectionService.ts';

/**
 * Parser tags whose content MediaWiki treats as literal text: a `<!--` inside
 * one of them is not a comment. Matched case-insensitively.
 */
const LITERAL_TAGS: ReadonlySet<string> = new Set([
	'nowiki',
	'pre',
	'syntaxhighlight',
	'source',
	'templatedata',
	'code',
]);

export interface HtmlCommentSpan {
	/** Index of the opening `<!--` in the source. */
	start: number;
	/** Index just past the closing `-->` (or the end of the source when unclosed). */
	end: number;
	/** Comment text with the `<!--` / `-->` markers stripped and outer whitespace trimmed. */
	text: string;
	/** 1-based line number of the opening marker. */
	line: number;
}

export interface SourceHeading {
	/** Index of the heading line in the source. */
	offset: number;
	/** Heading depth as an `=` count (1..6). */
	level: number;
	heading: string;
	/** 1-based line number. */
	line: number;
}

export interface ScanResult {
	comments: HtmlCommentSpan[];
	/** Ranges of literal-tag blocks (`<nowiki>`, `<pre>`, …) whose text is not parsed. */
	literalRanges: { start: number; end: number }[];
}

const OPEN_TAG_RE = /<([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*?)?(\/?)>/y;

/**
 * Scans wikitext for HTML comments. An unclosed `<!--` runs to the end of the
 * text, matching what the wiki's parser does with one. Comments inside a
 * literal parser tag (`<nowiki>`, `<pre>`, `<syntaxhighlight>`, `<source>`,
 * `<templatedata>`, `<code>`) are text, not comments, and are skipped.
 */
export function scanSource(source: string): ScanResult {
	const comments: HtmlCommentSpan[] = [];
	const literalRanges: { start: number; end: number }[] = [];
	let i = 0;
	let line = 1;
	const advance = (to: number): void => {
		for (; i < to; i++) {
			if (source[i] === '\n') {
				line++;
			}
		}
	};

	while (i < source.length) {
		if (source.startsWith('<!--', i)) {
			const start = i;
			const startLine = line;
			const closeIdx = source.indexOf('-->', i + 4);
			const end = closeIdx === -1 ? source.length : closeIdx + 3;
			const inner = source.slice(i + 4, closeIdx === -1 ? source.length : closeIdx);
			advance(end);
			comments.push({ start, end, text: inner.trim(), line: startLine });
			continue;
		}
		if (source[i] === '<') {
			OPEN_TAG_RE.lastIndex = i;
			const match = OPEN_TAG_RE.exec(source);
			if (match !== null) {
				const tag = match[1].toLowerCase();
				const selfClosing = match[2] === '/';
				if (LITERAL_TAGS.has(tag) && !selfClosing) {
					const blockStart = i;
					const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
					closeRe.lastIndex = i + match[0].length;
					const close = closeRe.exec(source);
					const end = close === null ? source.length : close.index + close[0].length;
					advance(end);
					literalRanges.push({ start: blockStart, end });
					continue;
				}
				advance(i + match[0].length);
				continue;
			}
		}
		advance(i + 1);
	}
	return { comments, literalRanges };
}

/** The HTML comments of a wikitext source, in source order. */
export function findHtmlComments(source: string): HtmlCommentSpan[] {
	return scanSource(source).comments;
}

/** Replaces every non-newline character in the given ranges with a space. */
function maskRanges(source: string, ranges: readonly { start: number; end: number }[]): string {
	const chars = source.split('');
	for (const { start, end } of ranges) {
		for (let i = start; i < end && i < chars.length; i++) {
			if (chars[i] !== '\n') {
				chars[i] = ' ';
			}
		}
	}
	return chars.join('');
}

/**
 * Finds heading lines (`== Heading ==`) in the source, ignoring anything inside
 * HTML comments or literal parser tags. Headings come from the page's own
 * wikitext; headings emitted by templates do not appear here.
 */
export function findHeadings(source: string): SourceHeading[] {
	const { comments, literalRanges } = scanSource(source);
	const masked = maskRanges(source, [
		...literalRanges,
		...comments.map((c) => ({ start: c.start, end: c.end })),
	]);
	const headings: SourceHeading[] = [];
	let offset = 0;
	let lineNo = 1;
	for (const rawLine of masked.split('\n')) {
		const lineStart = offset;
		offset += rawLine.length + 1;
		const line = rawLine.replace(/\r$/, '');
		const match = /^(={1,6})\s*(.*?)\s*\1\s*$/.exec(line);
		if (match !== null && match[2].trim() !== '') {
			headings.push({
				offset: lineStart,
				level: match[1].length,
				heading: match[2].trim(),
				line: lineNo,
			});
		}
		lineNo++;
	}
	return headings;
}

export interface PlacedComment {
	section: string;
	heading: string | null;
	editable: boolean;
	text: string;
	line: number;
}

export interface HtmlCommentReport {
	comments: PlacedComment[];
	/** Only the sections that carry at least one comment, with their counts. */
	outline: CommentedSectionRef[];
	commentCount: number;
	approximate: boolean;
	warning?: string;
}

function byteOffsetsOf(source: string, charOffsets: readonly number[]): number[] {
	const sorted = [...charOffsets].sort((a, b) => a - b);
	const bytes: number[] = [];
	let last = 0;
	let bytesSoFar = 0;
	for (const offset of sorted) {
		bytesSoFar += Buffer.byteLength(source.slice(last, offset), 'utf8');
		bytes.push(bytesSoFar);
		last = offset;
	}
	return bytes;
}

function sourceSectionRefs(
	source: string,
	headings: readonly SourceHeading[],
	totalBytes: number,
): SectionRef[] {
	const byteOffsets = byteOffsetsOf(
		source,
		headings.map((h) => h.offset),
	);
	const sizeAt = (index: number): number | null => {
		const next = byteOffsets[index + 1] ?? totalBytes;
		const size = next - byteOffsets[index];
		return size > 0 ? size : null;
	};
	const leadEnd = byteOffsets[0];
	const lead: SectionRef = {
		section: '0',
		heading: null,
		level: 0,
		editable: true,
		bytes: leadEnd !== undefined && leadEnd > 0 ? leadEnd : null,
	};
	return [
		lead,
		...headings.map((h, index) => ({
			section: String(index + 1),
			heading: h.heading,
			level: h.level,
			editable: true,
			bytes: sizeAt(index),
		})),
	];
}

/**
 * Attributes each comment to the section it starts in.
 *
 * Section numbers come from the wiki's parsed section list (`sectionEntries`),
 * aligned against the headings found in the page source. When the two disagree
 * — template-generated or transcluded headings — attribution falls back to the
 * source's own headings, numbered in source order, and is flagged approximate.
 */
export function placeHtmlComments({
	source,
	totalBytes,
	comments,
	sectionEntries,
}: {
	source: string;
	totalBytes: number;
	comments: readonly HtmlCommentSpan[];
	sectionEntries: readonly SectionEntry[];
}): HtmlCommentReport {
	const apiRefs = toSectionRefs(sectionEntries, totalBytes);
	const headings = findHeadings(source);
	const editableApi = apiRefs.filter((ref) => ref.section !== '0');
	const aligned =
		headings.length === editableApi.length &&
		headings.every((h, index) => h.heading === editableApi[index].heading);

	let refs: SectionRef[];
	let headingSections: (SectionRef | null)[];
	let warning: string | undefined;
	if (aligned) {
		refs = apiRefs;
		headingSections = editableApi;
	} else {
		const effectiveBytes = totalBytes > 0 ? totalBytes : Buffer.byteLength(source, 'utf8');
		refs = sourceSectionRefs(source, headings, effectiveBytes);
		headingSections = refs.filter((ref) => ref.section !== '0');
		warning =
			'Section numbers come from the page source headings; the wiki parsed a different section list (template-generated or transcluded headings), so a section= number may address a different section.';
	}

	const sectionFor = (comment: HtmlCommentSpan): SectionRef => {
		let found: SectionRef | null = null;
		for (const [index, heading] of headings.entries()) {
			if (heading.offset > comment.start) {
				break;
			}
			found = headingSections[index] ?? null;
		}
		return found ?? refs[0];
	};

	const counts = new Map<string, number>();
	const placed: PlacedComment[] = comments.map((comment) => {
		const ref = sectionFor(comment);
		counts.set(ref.section, (counts.get(ref.section) ?? 0) + 1);
		return {
			section: ref.section,
			heading: ref.heading,
			editable: ref.editable,
			text: comment.text,
			line: comment.line,
		};
	});

	const outline: CommentedSectionRef[] = refs
		.filter((ref) => (counts.get(ref.section) ?? 0) > 0)
		.map((ref) => ({ ...ref, comments: counts.get(ref.section) ?? 0 }));

	return {
		comments: placed,
		outline,
		commentCount: placed.length,
		approximate: !aligned,
		...(warning === undefined ? {} : { warning }),
	};
}
