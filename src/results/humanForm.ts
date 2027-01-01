import { z } from 'zod';
import { renderOutlineLines, type SectionRef } from './sectionRef.ts';

/** Environment variable and config key for the server-wide `humanForm` default. */
export const HUMAN_FORM_ENV_VAR = 'MCP_HUMAN_FORM';

export const HUMAN_FORM_ARG_DESCRIPTION =
	'Return the legacy human-readable outline strings (e.g. "1 (History) — 2.1 KB") instead of structured section objects. Defaults to the server humanForm setting (false).';

/** Shared input field merged into every tool schema by the registry. */
export const humanFormSchema = z.boolean().optional().describe(HUMAN_FORM_ARG_DESCRIPTION);

const sectionRefSchema = z.object({
	section: z.string(),
	heading: z.string().nullable(),
	level: z.number(),
	editable: z.boolean(),
	bytes: z.number().nullable(),
	comments: z.number().optional(),
});

/** Whether a value is a structured section ref (optionally with a comment count). */
function isSectionRef(value: unknown): value is SectionRef & { comments?: number } {
	return sectionRefSchema.safeParse(value).success;
}

function isSectionRefArray(value: unknown[]): value is (SectionRef & { comments?: number })[] {
	return value.length > 0 && value.every(isSectionRef);
}

/**
 * Rewrites a structured payload into its human form: every array of section
 * refs becomes the legacy outline lines (`toOutlineLines` output; a
 * `CommentedSectionRef` array adds its `— N comments` suffix). Every other
 * value passes through unchanged.
 */
export function humanizePayload(data: unknown): unknown {
	if (Array.isArray(data)) {
		if (isSectionRefArray(data)) {
			const withComments = data.some((ref) => typeof ref.comments === 'number');
			return renderOutlineLines(data, { comments: withComments });
		}
		return data.map((item) => humanizePayload(item));
	}
	if (typeof data === 'object' && data !== null) {
		const out: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(data)) {
			out[key] = humanizePayload(value);
		}
		return out;
	}
	return data;
}
