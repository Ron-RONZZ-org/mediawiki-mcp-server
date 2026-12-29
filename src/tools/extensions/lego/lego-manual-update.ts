import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateClearField,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';

const inputSchema = {
	clear: z
		.array(z.string())
		.optional()
		.describe('Fact fields to remove (the field must not also carry a value).'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = ['clear', 'comment'] as const;

export const legoManualUpdate: Tool<typeof inputSchema> = {
	name: 'lego-manual-update',
	description:
		"Updates an existing Lego: page's manual HTML and/or LEGO-set facts. Omit `manual` to keep the current manual; provided facts replace the managed statements; `clear` removes a fact field. Use lego-publish for the first publication. Enforces the same fields as the wiki's action=addlego module.",
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('lego', inputSchema, { clearField: true }),
	annotations: {
		title: 'Update LEGO manual',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'update LEGO manual',
	target: (a) => argString(a, 'page') ?? '',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const clearProblem = validateClearField(entry, 'lego', args.clear);
		if (clearProblem !== undefined) {
			return ctx.format.invalidInput(clearProblem);
		}
		const record = args as unknown as Record<string, unknown>;
		const prepared = await prepareContractFields(ctx, entry, 'lego', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const params: Record<string, string> = {
			action: 'addlego',
			update: '1',
			...prepared.prepared.params,
		};
		if (args.clear !== undefined && args.clear.length > 0) {
			params.clear = args.clear.join(',');
		}
		if (typeof args.comment === 'string' && args.comment !== '') {
			params.summary = args.comment;
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addlego response shape
		const response = (await ctx.edit.submit(mwn, params)) as {
			lego?: {
				entityId?: string;
				pageTitle?: string;
				manualTitle?: string;
				manualRevisionId?: number;
				updated?: string | boolean;
			};
		};
		const lego = response?.lego;
		if (lego?.pageTitle === undefined) {
			return ctx.format.invalidInput(
				'The wiki did not return the updated LEGO set; check that the page exists.',
			);
		}
		return ctx.format.ok({
			pageTitle: lego.pageTitle,
			manualTitle: lego.manualTitle ?? null,
			entityId: lego.entityId ?? null,
			manualRevisionId: lego.manualRevisionId ?? null,
			updated: lego.updated === '1' || lego.updated === true,
		});
	},
};
