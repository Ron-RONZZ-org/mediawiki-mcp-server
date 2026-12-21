import { z, type ZodTypeAny } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import {
	LEGO_CLEARABLE_FIELDS,
	LEGO_FIELD_NAMES,
} from '../embeddable-content/generated/fieldContract.ts';

const ITEM_OR_EMPTY = /^([Qq]\d+)?$/;

const FIELD_VALIDATORS = {
	page: z.string().min(1).max(255).describe('The existing Lego: page name (namespace implied).'),
	manual: z
		.string()
		.min(1)
		.optional()
		.describe('Replace the complete HTML manual at Lego:<page>/manual. Omit to keep it.'),
	description: z.string().max(2000).optional(),
	designer: z.string().optional().describe('Comma/semicolon-separated designer item IDs.'),
	pieces: z.string().regex(/^\d+$/).optional(),
	brickSystem: z.string().optional(),
	intendedAge: z
		.string()
		.max(100)
		.optional()
		.describe('Intended age for building the set, e.g. "8+".'),
	setNumber: z.string().max(100).optional().describe('The set number, e.g. "10300".'),
	modelFile: z.string().regex(ITEM_OR_EMPTY, 'An item ID').optional(),
	designPackage: z.string().regex(ITEM_OR_EMPTY, 'An item ID').optional(),
	image: z.string().optional(),
	license: z.string().regex(ITEM_OR_EMPTY, 'An item ID').optional(),
	licenseInfo: z.string().max(250).optional(),
	year: z
		.string()
		.regex(/^(\d{4})?$/)
		.optional(),
	sourceUrl: z.string().optional(),
	manualPdf: z.string().optional().describe('PDF manual File: title or File item ID.'),
	language: z.string().max(20).optional(),
} satisfies Record<(typeof LEGO_FIELD_NAMES)[number], ZodTypeAny>;

const inputSchema = {
	...FIELD_VALIDATORS,
	clear: z
		.array(z.enum(LEGO_CLEARABLE_FIELDS))
		.optional()
		.describe('Fact fields to remove (the field must not also carry a value).'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

export const legoManualUpdate: Tool<typeof inputSchema> = {
	name: 'lego-manual-update',
	description:
		"Updates an existing Lego: page's manual HTML and/or LEGO-set facts. Omit `manual` to keep the current manual; provided facts replace the managed statements; `clear` removes a fact field. Use lego-publish for the first publication. Enforces the same fields as the wiki's action=addlego module.",
	inputSchema,
	annotations: {
		title: 'Update LEGO manual',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'update LEGO manual',
	target: (a) => a.page,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const params: Record<string, string> = {
			action: 'addlego',
			page: args.page,
			update: '1',
		};
		for (const field of LEGO_FIELD_NAMES) {
			const value = args[field];
			if (field !== 'page' && typeof value === 'string' && value !== '') {
				params[field] = value;
			}
		}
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
