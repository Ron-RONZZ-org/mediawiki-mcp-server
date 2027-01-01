import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';

const pageArg = z
	.string()
	.min(1)
	.describe('The Animation: page name (namespace implied), e.g. "PolymerBasics/Newman".');

const manifestGetSchema = { page: pageArg } as const;

export const animationTestGet: Tool<typeof manifestGetSchema> = {
	name: 'animation-test-get',
	description:
		'Reads the Animation: page test manifest (`Animation:<page>/test`, name-keyed cases; the runner always enforces the implicit baseline checks: page/console errors, CSP/network, runtime rendered, first-frame, reduced-motion, narrow viewport). Returns exists, testRev, manifest and source. Use animation-test-set to change it and animation-test-run to execute it.',
	inputSchema: manifestGetSchema,
	annotations: {
		title: 'Get animation test manifest',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	},
	failureVerb: 'read the animation test manifest',
	target: (a) => a.page,
	async handle({ page }, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const raw = await mwn.request({
			action: 'animationtestedit',
			operation: 'get',
			page,
			formatversion: '2',
		});
		const response = raw as { animationtestedit?: Record<string, unknown> };
		if (response.animationtestedit === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=animationtestedit (is the Animation test API deployed?).',
			);
		}
		return ctx.format.ok(response.animationtestedit);
	},
};

const manifestSetSchema = {
	page: pageArg,
	operation: z
		.enum(['replace', 'append', 'insert', 'replace-case', 'set-viewport'])
		.describe(
			'replace = whole manifest; append = add cases; insert = add case before/after a case name; replace-case = replace case by name; set-viewport = viewport only.',
		),
	latestId: z
		.number()
		.int()
		.positive()
		.optional()
		.describe(
			'Current test subpage revision id from animation-test-get; stale values fail with edit_conflict.',
		),
	cases: z
		.array(z.record(z.string(), z.unknown()))
		.optional()
		.describe('Case objects for replace/append (each { name, steps }).'),
	case: z
		.record(z.string(), z.unknown())
		.optional()
		.describe('Single case object for insert/replace-case.'),
	name: z.string().optional().describe('Case name to replace (replace-case).'),
	before: z.string().optional().describe('Insert before this case name.'),
	after: z.string().optional().describe('Insert after this case name.'),
	viewport: z
		.tuple([z.number().int(), z.number().int()])
		.optional()
		.describe('[width, height] for set-viewport or replace.'),
	summary: z.string().optional().describe('Edit summary.'),
} as const;

export const animationTestSet: Tool<typeof manifestSetSchema> = {
	name: 'animation-test-set',
	description:
		'Edits the Animation: page test manifest by name (no line numbers): replace, append, insert before/after a case name, replace-case, or set-viewport. Cases are unique by `name`; steps use verbs click, press, evaluate (with optional equals/matches/notEquals), waitForMs, drag, resize, emulateMedia, reload, screenshot. The baseline checks are implicit — list only animation-specific interaction cases. Returns the new testRev, cases (names) and manifest.',
	inputSchema: manifestSetSchema,
	annotations: {
		title: 'Edit animation test manifest',
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'edit the animation test manifest',
	target: (a) => a.page,
	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params: Record<string, unknown> = {
			action: 'animationtestedit',
			page: args.page,
			operation: args.operation,
			formatversion: '2',
		};
		if (args.latestId !== undefined) params.latestId = args.latestId;
		if (args.cases !== undefined) params.cases = JSON.stringify(args.cases);
		if (args.case !== undefined) params.case = JSON.stringify(args.case);
		if (args.name !== undefined) params.name = args.name;
		if (args.before !== undefined) params.before = args.before;
		if (args.after !== undefined) params.after = args.after;
		if (args.viewport !== undefined) params.viewport = JSON.stringify(args.viewport);
		if (args.summary !== undefined) params.summary = args.summary;
		try {
			const raw = await ctx.edit.submit(mwn, params);
			const response = raw as { animationtestedit?: Record<string, unknown> };
			if (response.animationtestedit === undefined) {
				return ctx.format.error(
					'upstream_failure',
					'The wiki did not return the edited test manifest.',
				);
			}
			return ctx.format.ok(response.animationtestedit);
		} catch (e) {
			return ctx.format.error('invalid_input', e instanceof Error ? e.message : String(e));
		}
	},
};

const manifestRemoveSchema = {
	page: pageArg,
	latestId: z.number().int().positive().optional(),
	names: z
		.array(z.string())
		.optional()
		.describe('Case names to remove. Omit with all=true to delete the whole test subpage.'),
	all: z.boolean().optional().describe('Delete the test subpage entirely (baseline still runs).'),
} as const;

export const animationTestRemove: Tool<typeof manifestRemoveSchema> = {
	name: 'animation-test-remove',
	description:
		'Removes named cases from the Animation: test manifest, or deletes the `Animation:<page>/test` subpage entirely (`all: true` or no names). The implicit baseline checks still run on future runs.',
	inputSchema: manifestRemoveSchema,
	annotations: {
		title: 'Remove animation test cases',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'remove animation test cases',
	target: (a) => a.page,
	async handle({ page, latestId, names, all }, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params: Record<string, unknown> = {
			action: 'animationtestedit',
			page,
			operation: 'remove',
			names: (names ?? []).join(','),
			all: all === true,
			formatversion: '2',
		};
		if (latestId !== undefined) params.latestId = latestId;
		try {
			const raw = await ctx.edit.submit(mwn, params);
			const response = raw as { animationtestedit?: Record<string, unknown> };
			return ctx.format.ok(response.animationtestedit ?? {});
		} catch (e) {
			return ctx.format.error('invalid_input', e instanceof Error ? e.message : String(e));
		}
	},
};

const runSchema = {
	page: pageArg,
	rev: z
		.number()
		.int()
		.positive()
		.optional()
		.describe('Pin the Animation page revision (default: latest).'),
} as const;

export const animationTestRun: Tool<typeof runSchema> = {
	name: 'animation-test-run',
	description:
		'Runs the wiki animation test runner for an Animation: page: the implicit baseline (HTTP load, page/console errors, blocked requests, metadata, runtime rendered, images decoded, first-frame screenshot, reduced-motion reload, narrow viewport) plus the name-keyed cases in `Animation:<page>/test`. Returns pass, baseline checks, per-case step results, console/request details and durationMs. Use this instead of driving Playwright manually; use the browser tools only to debug a failing case.',
	inputSchema: runSchema,
	annotations: {
		title: 'Run animation tests',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'run animation tests',
	target: (a) => a.page,
	async handle({ page, rev }, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params: Record<string, string | number> = {
			action: 'animationtest',
			page,
			formatversion: '2',
		};
		if (rev !== undefined) params.rev = rev;
		const raw = await mwn.request(params);
		const response = raw as { animationtest?: Record<string, unknown> };
		if (response.animationtest === undefined) {
			return ctx.format.error(
				'upstream_failure',
				'The wiki did not answer action=animationtest (is the test runner configured?).',
			);
		}
		return ctx.format.ok(response.animationtest);
	},
};
