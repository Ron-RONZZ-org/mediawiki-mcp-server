import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import { resolveContentField } from '../../../services/contentSource.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateCreateFields,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';

// The media fields are NOT declared here: the tool's JSON Schema is built
// from the wiki's live field contract (the animation flow of
// action=libresciencetools-contract), so a field added on the wiki appears without an
// MCP release. Only the static control arguments live in the zod core shape.
const inputSchema = {
	page: z
		.string()
		.describe('The Animation: page name (the namespace is implied), e.g. "PolymerBasics/Newman".'),
	content: z
		.string()
		.optional()
		.describe(
			'The animation document: a complete HTML document, or an SVG document (wrapped into the minimal HTML shell by the wiki). Pass content or sourcePath, not both.',
		),
	sourcePath: z
		.string()
		.optional()
		.describe(
			'Absolute path of a local file whose text becomes content, read from inside an allowed content root (MCP_CONTENT_ROOTS, default /veramiko). The response echoes contentSha256 and contentBytes of the text written. Pass content or sourcePath, not both.',
		),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = ['comment', 'sourcePath'] as const;

export const createAnimation: Tool<typeof inputSchema> = {
	name: 'animation-create',
	description:
		'Creates an Animation: page and its semantic item in one call on a wiki with the Animations and LibreScienceTools extensions. `page` and `content` are required; `content` is a complete HTML document or an SVG (the wiki wraps an SVG into the minimal HTML shell the sandboxed frame serves). The item is labelled "<leaf title> (Animation)" and classified `instance of animation`; the optional facts become its statements: attributedTo (author entities), author (free-text author name), source (source-work entities), sourceUrl, year, license, licenseInfo and topic. A missing author or license is allowed (the returned missingAuthorship flag is true and the page shows a Fix banner). Use update-animation for an existing page. Resolve entity IDs with wikibase-search-entities first.',
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('animation', inputSchema),
	annotations: {
		title: 'Create animation',
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'create animation',
	target: (a) => argString(a, 'page') ?? '',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const record = args as unknown as Record<string, unknown>;
		const supplied = resolveContentField(record.content, args.sourcePath);
		if (!supplied.ok) {
			return ctx.format.invalidInput(supplied.message);
		}
		if (supplied.content !== undefined) {
			record.content = supplied.content.text;
		}
		const missing = validateCreateFields(entry, 'animation', 'animation', record);
		if (missing !== undefined) {
			return ctx.format.invalidInput(missing);
		}
		const prepared = await prepareContractFields(ctx, entry, 'animation', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const params: Record<string, string> = {
			action: 'addanimation',
			...prepared.prepared.params,
		};
		if (args.comment !== undefined && args.comment !== '') {
			params.summary = args.comment;
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addanimation response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			content?: {
				entityId?: string | null;
				pageTitle?: string;
				pageRevisionId?: number;
				missingAuthorship?: string | boolean;
				created?: string | boolean;
			};
		};
		const content = response?.content;
		if (content?.pageTitle === undefined) {
			return ctx.format.invalidInput(
				'The wiki did not return the created animation page; check the page name and content.',
			);
		}
		return ctx.format.ok({
			pageTitle: content.pageTitle,
			entityId: content.entityId ?? null,
			pageRevisionId: content.pageRevisionId,
			missingAuthorship: truthy(content.missingAuthorship),
			...(supplied.content !== undefined
				? { contentBytes: supplied.content.bytes, contentSha256: supplied.content.sha256 }
				: {}),
			created: truthy(content.created),
		});
	},
};

export function truthy(value: string | boolean | undefined): boolean {
	return value === true || value === '1';
}
