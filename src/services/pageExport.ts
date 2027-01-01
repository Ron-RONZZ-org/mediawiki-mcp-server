import { toOutlineLines, type SectionEntry } from './sectionService.ts';

/** Longest slug in an exported file name, in code points. */
export const EXPORT_SLUG_MAX_LENGTH = 120;

/** Which body files an export writes; the outline file is always written. */
export type ExportContent = 'source' | 'html' | 'both';

/**
 * Turns a page title or a site label into one path segment for an exported
 * file name: characters that are not letters, digits, dot, underscore or
 * hyphen become "-", runs collapse, and leading/trailing dots and hyphens are
 * trimmed. Path separators never survive, so a title cannot escape the output
 * directory.
 */
export function exportSlug(label: string): string {
	const replaced = label
		.normalize('NFKC')
		.replace(/[^\p{L}\p{N}._-]+/gu, '-')
		.replace(/-+/g, '-')
		.replace(/^[-.]+|[-.]+$/g, '');
	if (replaced === '') {
		return 'page';
	}
	const chars = Array.from(replaced);
	if (chars.length <= EXPORT_SLUG_MAX_LENGTH) {
		return replaced;
	}
	return chars
		.slice(0, EXPORT_SLUG_MAX_LENGTH)
		.join('')
		.replace(/[-.]+$/g, '');
}

export interface ExportFileNames {
	readonly outline: string;
	readonly source?: string;
	readonly html?: string;
}

/**
 * The file names of one page export:
 * `<title>-<revision>-<site>-OUTLINE.wiki`, plus `-SOURCE.wiki` and/or
 * `-RENDERED-CONTENT.html` for the body formats asked for. The revision makes
 * a name content-addressed: the same revision always maps to the same file.
 */
export function exportFileNames({
	title,
	revisionId,
	siteLabel,
	content,
}: {
	readonly title: string;
	readonly revisionId: number;
	readonly siteLabel: string;
	readonly content: ExportContent;
}): ExportFileNames {
	const prefix = `${exportSlug(title)}-${revisionId}-${exportSlug(siteLabel)}`;
	return {
		outline: `${prefix}-OUTLINE.wiki`,
		...(content === 'source' || content === 'both' ? { source: `${prefix}-SOURCE.wiki` } : {}),
		...(content === 'html' || content === 'both'
			? { html: `${prefix}-RENDERED-CONTENT.html` }
			: {}),
	};
}

/**
 * The OUTLINE.wiki file: a wikitext comment naming the page and revision,
 * then the numbered section outline `section=` accepts, one section per line.
 */
export function outlineFileText({
	title,
	revisionId,
	url,
	entries,
	totalBytes,
}: {
	readonly title: string;
	readonly revisionId: number;
	readonly url: string;
	readonly entries: readonly SectionEntry[];
	readonly totalBytes?: number;
}): string {
	const header =
		`<!-- Section outline of "${commentSafe(title)}" (revision ${revisionId}): ` +
		`${commentSafe(url)} -->`;
	return `${header}\n${toOutlineLines(entries, totalBytes).join('\n')}\n`;
}

// A value inside a wikitext comment cannot close it early.
function commentSafe(text: string): string {
	return text.replace(/--+>/g, '--');
}
