import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { fileExists } from '../../../wikis/fileExistence.ts';
import { uploadedPayload } from '../../../wikis/fileUpload.ts';
import { attachImageFacts } from '../../imageFacts.ts';
import { argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateCreateFields,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';

// The LEGO-set fields are NOT declared here: the tool's JSON Schema is built
// from the wiki's live field contract (the lego flow of
// action=libresciencetools-contract). Only the static control arguments live here.
const inputSchema = {
	modelPath: z.string().optional().describe('Local .mpd file to upload as File:<page>.mpd.'),
	packagePath: z.string().optional().describe('Local .zip package to upload as File:<page>.zip.'),
	renderPath: z.string().optional().describe('Local render image to upload as File:<page>.png.'),
	manualPdfPath: z
		.string()
		.optional()
		.describe('Local PDF manual to upload as File:<page> instructions.pdf.'),
	author: z
		.string()
		.max(250)
		.optional()
		.describe('Author name recorded on the uploaded file items.'),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = [
	'modelPath',
	'packagePath',
	'renderPath',
	'manualPdfPath',
	'author',
	'comment',
] as const;

/** Upload one local file (if it does not already exist) and return its File title + item id. */
async function uploadIfGiven(
	ctx: ToolContext,
	mwn: Awaited<ReturnType<ToolContext['mwn']>>,
	path: string | undefined,
	title: string,
	description: string,
	license: string | undefined,
	author: string | undefined,
): Promise<{ title: string; itemId?: string; pageUrl?: string } | undefined> {
	if (path === undefined || path.trim() === '') {
		return undefined;
	}
	let resolvedPath: string;
	try {
		resolvedPath = await ctx.uploadDirs.resolve(path);
	} catch (error) {
		throw new Error(`upload path rejected: ${String(error)}`);
	}
	if (await fileExists(mwn, title)) {
		return { title };
	}
	const data = await ctx.edit.submitUpload(
		mwn,
		resolvedPath,
		title,
		`Uploaded for ${description}`,
		{
			comment: `lego-publish: ${description}`,
		},
	);
	const payload = await uploadedPayload(ctx, data, title);
	const extra = await attachImageFacts(ctx, mwn, `File:${payload.filename}`, {
		description,
		...(license !== undefined && license !== '' ? { license } : {}),
		...(author !== undefined && author !== '' ? { author } : {}),
	});
	return {
		title: `File:${payload.filename}`,
		pageUrl: payload.pageUrl,
		...(typeof extra.imageItemId === 'string' ? { itemId: extra.imageItemId } : {}),
	};
}

export const legoPublish: Tool<typeof inputSchema> = {
	name: 'lego-publish',
	description:
		'Publishes a LEGO set on a wiki with the Lego extension: creates or reuses the LEGO-set item, writes the Lego:<page> page and the complete HTML manual at Lego:<page>/manual (`manual`), attaches the facts (designer, pieces, brickSystem, modelFile, designPackage, image, license, licenseInfo, year, sourceUrl), links the manual access entries (HTML URL + optional PDF access file), and optionally uploads local model/package/render/manual-PDF files with their File: items first. Use lego-manual-update for existing pages.',
	inputSchema,
	jsonSchema: () => buildAddToolJsonSchema('lego', inputSchema),
	annotations: {
		title: 'Publish LEGO set',
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'publish LEGO set',
	target: (a) => argString(a, 'page') ?? '',

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const record = args as unknown as Record<string, unknown>;
		const missing = validateCreateFields(entry, 'lego', 'lego-set', record);
		if (missing !== undefined) {
			return ctx.format.invalidInput(missing);
		}
		const prepared = await prepareContractFields(ctx, entry, 'lego', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const page = argString(args, 'page') ?? '';
		const license = argString(args, 'license');
		const image = argString(args, 'image');
		const uploads: Record<string, unknown> = {};
		const overrides: Record<string, string> = {};

		const model = await uploadIfGiven(
			ctx,
			mwn,
			args.modelPath,
			`File:${page}.mpd`,
			`${page} LDraw model`,
			license,
			args.author,
		);
		if (model !== undefined) {
			uploads.model = model;
			if (model.itemId !== undefined) {
				overrides.modelFile = model.itemId;
			}
		}
		const pkg = await uploadIfGiven(
			ctx,
			mwn,
			args.packagePath,
			`File:${page}.zip`,
			`${page} complete package`,
			license,
			args.author,
		);
		if (pkg !== undefined) {
			uploads.package = pkg;
			if (pkg.itemId !== undefined) {
				overrides.designPackage = pkg.itemId;
			}
		}
		const render = await uploadIfGiven(
			ctx,
			mwn,
			args.renderPath,
			`File:${page}.png`,
			`${page} render`,
			license,
			args.author,
		);
		if (render !== undefined) {
			uploads.render = render;
		}
		const pdf = await uploadIfGiven(
			ctx,
			mwn,
			args.manualPdfPath,
			`File:${page} instructions.pdf`,
			`${page} build booklet`,
			license,
			args.author,
		);
		if (pdf !== undefined) {
			uploads.manualPdf = pdf;
			overrides.manualPdf = pdf.title;
		}

		const params: Record<string, string> = {
			action: 'addlego',
			...prepared.prepared.params,
		};
		Object.assign(params, overrides);
		if (image === undefined && render?.pageUrl !== undefined) {
			params.image = render.pageUrl;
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
				pageRevisionId?: number;
				manualRevisionId?: number;
				created?: string | boolean;
			};
		};
		const lego = response?.lego;
		if (lego?.pageTitle === undefined) {
			return ctx.format.invalidInput(
				'The wiki did not return the created LEGO set; check the page and manual content.',
			);
		}
		let verified = false;
		if (lego.entityId !== undefined) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wbgetentities response shape
			const check = (await mwn.request({
				action: 'wbgetentities',
				ids: lego.entityId,
				props: 'labels|claims',
				format: 'json',
				formatversion: '2',
			})) as { entities?: Record<string, { missing?: unknown; claims?: unknown }> };
			verified = check.entities?.[lego.entityId]?.missing === undefined;
		}
		return ctx.format.ok({
			pageTitle: lego.pageTitle,
			manualTitle: lego.manualTitle ?? null,
			entityId: lego.entityId ?? null,
			pageRevisionId: lego.pageRevisionId ?? null,
			manualRevisionId: lego.manualRevisionId ?? null,
			created: lego.created === '1' || lego.created === true,
			verified,
			...(Object.keys(uploads).length > 0 ? { uploads } : {}),
		});
	},
};
