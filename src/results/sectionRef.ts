import type { SectionEntry } from '../services/sectionService.ts';

/**
 * A numbered section as structured data — the default shape of every section
 * outline in a tool payload (`get-page-content`, `get-pages`, truncation
 * markers, `locate-html-comments`). `humanForm=true` renders these back to the
 * legacy outline lines (`"1 (History) — 2.1 KB"`).
 */
export interface SectionRef {
	/** The number `section=` addresses: "0" for the lead, otherwise the API's section index. */
	section: string;
	/** Heading text; null for the lead. */
	heading: string | null;
	/** Heading depth as an `=` count (2..6); 0 for the lead. */
	level: number;
	/** False when the heading is transcluded and no `section=` value edits it. */
	editable: boolean;
	/** Byte size of the section, or null when it cannot be measured. */
	bytes: number | null;
}

/** A section ref with the number of HTML comments located in it. */
export interface CommentedSectionRef extends SectionRef {
	comments: number;
}

/** The label `renderOutlineLines` gives the lead section (whose heading is null). */
export const LEAD_LABEL = 'Lead';

export function formatBytes(bytes: number): string {
	return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

/** One section entry as a `SectionRef` (no size unless the caller knows it). */
export function sectionRefOf(entry: SectionEntry, bytes: number | null = null): SectionRef {
	return {
		section: entry.index,
		heading: entry.line,
		level: entry.level,
		editable: entry.editable,
		bytes,
	};
}

/**
 * The structured page outline: the lead entry, then every editable section,
 * numbered with the value `section=` accepts. Transcluded headings are left
 * out — they appear on the page but no `section=` value addresses them.
 */
export function toSectionRefs(entries: readonly SectionEntry[], totalBytes?: number): SectionRef[] {
	const offsets = entries
		.map((e) => e.byteOffset)
		.filter((o): o is number => o !== undefined)
		.sort((a, b) => a - b);
	const sizeOf = (e: SectionEntry): number | null => {
		if (totalBytes === undefined || e.byteOffset === undefined) {
			return null;
		}
		const next = offsets.find((o) => o > e.byteOffset!);
		const size = (next ?? totalBytes) - e.byteOffset;
		return size > 0 ? size : null;
	};
	const leadEnd = offsets[0];
	const lead: SectionRef = {
		section: '0',
		heading: null,
		level: 0,
		editable: true,
		bytes: totalBytes !== undefined && leadEnd !== undefined && leadEnd > 0 ? leadEnd : null,
	};
	return [lead, ...entries.filter((e) => e.editable).map((e) => sectionRefOf(e, sizeOf(e)))];
}

/**
 * Renders section refs as the legacy outline lines, one per entry:
 * `0 (Lead) — 512 B`, `1 (History) — 2.1 KB`. With `comments: true` a
 * `CommentedSectionRef` additionally shows `— N comments`.
 */
export function renderOutlineLines(
	refs: readonly SectionRef[],
	options: { comments?: boolean } = {},
): string[] {
	return refs.map((ref) => {
		const label = ref.heading ?? LEAD_LABEL;
		const size = ref.bytes !== null && ref.bytes > 0 ? ` — ${formatBytes(ref.bytes)}` : '';
		const count = options.comments === true && 'comments' in ref ? ref.comments : undefined;
		const comments =
			typeof count === 'number' ? ` — ${count} comment${count === 1 ? '' : 's'}` : '';
		return `${ref.section} (${label})${size}${comments}`;
	});
}
