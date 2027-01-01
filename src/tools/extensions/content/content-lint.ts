import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';

const inputSchema = {
	page: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Lint the current revision of this page (e.g. "Template:Style layer"). Read rights are enforced on the wiki.',
		),
	revid: z.number().int().positive().optional().describe('Lint this specific revision id.'),
	text: z
		.string()
		.optional()
		.describe(
			'Lint arbitrary wikitext (e.g. an unsaved draft before saving it). Give exactly one of page, revid or text.',
		),
	raw: z
		.boolean()
		.optional()
		.describe(
			'Include the problems of a page that opted out with [[Category:noLint]] (they are suppressed by default).',
		),
} as const;

interface ContentLintProblem {
	rule: string;
	severity: string;
	line: number;
	column: number;
	excerpt: string;
	message: string;
	hint: string;
}

interface ContentLintResponse {
	wbcontentlint?: {
		title?: string;
		revid?: number;
		clean: boolean;
		optedOut: boolean;
		rulesSkipped: string[];
		problems: ContentLintProblem[];
	};
}

export const contentLint: Tool<typeof inputSchema> = {
	name: 'content-lint',
	description:
		"Runs the wiki's content lint (the same engine as the edit-form warning, the editor banner, Special:ContentLint and action=wbcontentlint) on a page, a revision or a wikitext draft. Reports, with line, column, message, fix hint and the source excerpt: `theme-literal` (a colour literal in an inline style that does not follow the day/night theme), `style-important` (!important in an inline style) and `math-unbalanced` (an unclosed $…$, $$…$$ or \\begin{env}). Non-blocking warnings. A page opting out via [[Category:noLint]] returns optedOut=true and no problems unless raw=true.",
	inputSchema,
	annotations: {
		title: 'Lint wikitext content',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	},
	failureVerb: 'lint content',
	target: (a) => a.page ?? a.text ?? String(a.revid),

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const chosen = [args.page, args.revid, args.text].filter((v) => v !== undefined).length;
		if (chosen !== 1) {
			return ctx.format.error('invalid_input', 'Give exactly one of page, revid or text.');
		}
		const mwn = await ctx.mwn();
		const raw = await mwn.request({
			action: 'wbcontentlint',
			format: 'json',
			formatversion: '2',
			...(args.page !== undefined ? { page: args.page } : {}),
			...(args.revid !== undefined ? { revid: args.revid } : {}),
			...(args.text !== undefined ? { text: args.text } : {}),
			...(args.raw === true ? { raw: 1 } : {}),
		});
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=wbcontentlint response shape; trusted at this boundary
		const response = raw as ContentLintResponse;
		if (response.wbcontentlint === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=wbcontentlint (is the content lint API deployed?).',
			);
		}
		return ctx.format.ok(response.wbcontentlint);
	},
};
