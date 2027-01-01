import { existsSync, lstatSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../runtime/tool.ts';
import type { ToolContext } from '../runtime/context.ts';
import { buildPageUrl } from '../wikis/utils.ts';
import { readPage, renderPage } from '../wikis/readPage.ts';
import {
	CONTENT_PATH_MAX_BYTES,
	contentRoots,
	resolveContentOutputDir,
	writeContentPath,
	type ContentFile,
} from '../services/contentSource.ts';
import { exportFileNames, outlineFileText } from '../services/pageExport.ts';

const inputSchema = {
	title: z.string().describe('Wiki page title'),
	content: z
		.enum(['source', 'html', 'both'])
		.optional()
		.default('source')
		.describe(
			'Which page body to export: wikitext source, rendered HTML, or both. The section outline is always written.',
		),
	outputDir: z
		.string()
		.describe(
			'Absolute path of the directory to write the exported files into, inside an allowed content root (MCP_CONTENT_ROOTS, default /veramiko). Created if it does not exist.',
		),
} as const;

type FileKind = 'outline' | 'source' | 'html';

interface WritePlan {
	readonly kind: FileKind;
	readonly path: string;
	readonly text: string;
}

function exportFilePayload(file: ContentFile): {
	path: string;
	bytes: number;
	sha256: string;
} {
	return { path: file.path, bytes: file.bytes, sha256: file.sha256 };
}

function preflightMessage(plan: WritePlan): string | undefined {
	const bytes = Buffer.byteLength(plan.text, 'utf8');
	if (bytes > CONTENT_PATH_MAX_BYTES) {
		return (
			`the exported ${plan.kind} file would be ${bytes} bytes; the limit is ` +
			`${CONTENT_PATH_MAX_BYTES}. Nothing was written.`
		);
	}
	if (!existsSync(plan.path)) {
		return undefined;
	}
	let stat: ReturnType<typeof lstatSync>;
	try {
		stat = lstatSync(plan.path);
	} catch {
		return undefined;
	}
	if (!stat.isFile()) {
		return `output path "${plan.path}" already exists and is not a regular file. Nothing was written.`;
	}
	const existing = createHash('sha256').update(readFileSync(plan.path)).digest('hex');
	const wanted = createHash('sha256').update(plan.text, 'utf8').digest('hex');
	if (existing !== wanted) {
		return (
			`output path "${plan.path}" already exists with different content; choose another ` +
			'outputDir. Nothing was written.'
		);
	}
	return undefined;
}

export const exportPageToFile: Tool<typeof inputSchema> = {
	name: 'export-page-to-file',
	description:
		"Exports a wiki page's wikitext source and/or rendered HTML to files in a local directory and " +
		'returns their paths, byte sizes, SHA-256 digests, and the page identity metadata (page ID, ' +
		"revision ID and timestamp, content model, size, URL) instead of the body. The page's whole " +
		'content is exported — never truncated, and the page-outline threshold does not apply. Always ' +
		'writes `<title>-<rev>-<site>-OUTLINE.wiki`, the numbered section outline whose numbers are the ' +
		"values `section=` accepts on get-page-content, alongside `-SOURCE.wiki` for content='source', " +
		"`-RENDERED-CONTENT.html` for content='html', or both for content='both'. `<site>` is the " +
		"wiki's siteLabel config, or the wiki's registry key when unset. outputDir must be an absolute " +
		'path inside an allowed content root (MCP_CONTENT_ROOTS, default /veramiko) and is created when ' +
		'missing. Each file is capped at 2097152 bytes (2 MiB, the same limit sourcePath accepts); an ' +
		'over-cap export writes nothing. File names carry the revision, so a repeated call is idempotent, ' +
		'and an existing file is accepted only when it already holds identical bytes. For a small page or ' +
		'a single section returned inline, use get-page-content; for a specific historical revision, use ' +
		'get-revision. Pass latestRevisionId as latestId to update-page for edit-conflict detection.',
	inputSchema,
	annotations: {
		title: 'Export page to file',
		// The call writes files on the server's filesystem: honest for clients,
		// while writesWiki: false keeps it out of the wiki write gate.
		readOnlyHint: false,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'export page',
	target: (a) => a.title,
	writesWiki: false,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const roots = contentRoots();
		const dirResult = resolveContentOutputDir(args.outputDir, roots);
		if (!dirResult.ok) {
			return ctx.format.invalidInput(dirResult.message);
		}

		const mwn = await ctx.mwn();
		const wantsSource = args.content === 'source' || args.content === 'both';
		const page = await readPage(mwn, args.title, {
			rvprop: wantsSource
				? 'ids|timestamp|contentmodel|size|content'
				: 'ids|timestamp|contentmodel|size',
			redirects: true,
		});
		if (page.missing) {
			return ctx.format.notFound(`Page "${args.title}" not found`);
		}
		const revision = page.revisions?.[0];
		if (revision?.revid === undefined) {
			return ctx.format.error(
				'upstream_failure',
				`The wiki returned no revision ID for "${args.title}".`,
			);
		}
		const title = page.title ?? args.title;
		const url = await buildPageUrl(ctx, title);
		const entries = await ctx.sections.list(mwn, args.title);
		const names = exportFileNames({
			title,
			revisionId: revision.revid,
			siteLabel: ctx.wiki.config.siteLabel ?? ctx.wiki.key,
			content: args.content,
		});

		const plans: WritePlan[] = [
			{
				kind: 'outline',
				path: join(dirResult.dir, names.outline),
				text: outlineFileText({
					title,
					revisionId: revision.revid,
					url,
					entries,
					totalBytes: revision.size,
				}),
			},
		];
		if (names.source !== undefined) {
			if (revision.content === undefined) {
				return ctx.format.error(
					'upstream_failure',
					`The wiki returned no wikitext for "${args.title}".`,
				);
			}
			plans.push({
				kind: 'source',
				path: join(dirResult.dir, names.source),
				text: revision.content,
			});
		}
		if (names.html !== undefined) {
			const rendered = await renderPage(mwn, { page: args.title });
			if (rendered.html === undefined) {
				return ctx.format.error(
					'upstream_failure',
					`The wiki returned no rendered HTML for "${args.title}".`,
				);
			}
			plans.push({ kind: 'html', path: join(dirResult.dir, names.html), text: rendered.html });
		}

		// Preflight every file before writing any, so a size cap or an existing
		// differing file leaves the directory untouched.
		for (const plan of plans) {
			const problem = preflightMessage(plan);
			if (problem !== undefined) {
				return ctx.format.invalidInput(problem);
			}
		}

		const files: Partial<Record<FileKind, ReturnType<typeof exportFilePayload>>> = {};
		const created: string[] = [];
		for (const plan of plans) {
			const existed = existsSync(plan.path);
			const result = writeContentPath(plan.path, plan.text, roots);
			if (!result.ok) {
				for (const path of created) {
					rmSync(path, { force: true });
				}
				return result.reason === 'io'
					? ctx.format.error('upstream_failure', result.message)
					: ctx.format.invalidInput(result.message);
			}
			if (!existed) {
				created.push(result.file.path);
			}
			files[plan.kind] = exportFilePayload(result.file);
		}

		return ctx.format.ok({
			title,
			pageId: page.pageid,
			latestRevisionId: revision.revid,
			latestRevisionTimestamp: revision.timestamp,
			contentModel: revision.contentmodel,
			size: revision.size,
			url,
			outputDir: dirResult.dir,
			files,
		});
	},
};
