import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ApiPage, ImageInfo } from 'mwn';
import type { Tool } from '../runtime/tool.ts';
import type { ToolContext } from '../runtime/context.ts';
import { contentFormatsFor, versionedFileUrl } from './fileContent.ts';

const inputSchema = {
	title: z.string().describe('File title (with or without the "File:" prefix)'),
} as const;

export const getFileInfo: Tool<typeof inputSchema> = {
	name: 'get-file-info',
	description:
		'Returns metadata for a file (uploader, timestamp, size, MIME type, content forms) along with download URLs for the thumbnail, preview, and original (versioned with `?_=<timestamp>`, so a re-uploaded file downloads its current revision rather than a stale CDN copy). contentFormats lists the forms get-file-content can return for this file: "image" (a raster the model can view), "source" (decoded SVG/text/PDF text), or both. The File: prefix is added automatically if omitted.',
	inputSchema,
	annotations: {
		title: 'Get file info',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'retrieve file data',
	target: (a) => a.title,

	async handle({ title }, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();

		const fileTitle = title.startsWith('File:') ? title : `File:${title}`;

		const response = await mwn.request({
			action: 'query',
			titles: fileTitle,
			prop: 'imageinfo',
			iiprop: 'url|size|mime|timestamp|user',
			iiurlwidth: 200,
			formatversion: '2',
		});

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- mwn API response shape; trusted at this boundary
		const page = response.query?.pages?.[0] as ApiPage | undefined;

		if (!page || page.missing) {
			return ctx.format.notFound(`File "${title}" not found`);
		}

		const info: ImageInfo | undefined = page.imageinfo?.[0];

		if (!info) {
			return ctx.format.notFound(`No file info available for "${title}"`);
		}

		const thumburl = (info as ImageInfo & { thumburl?: string }).thumburl;

		return ctx.format.ok({
			title: page.title,
			descriptionUrl: info.descriptionurl,
			timestamp: info.timestamp,
			user: info.user,
			size: info.size,
			mime: info.mime,
			url: info.url === undefined ? undefined : versionedFileUrl(info.url, info.timestamp),
			thumbnailUrl: thumburl === undefined ? undefined : versionedFileUrl(thumburl, info.timestamp),
			contentFormats: contentFormatsFor(info.mime),
		});
	},
};
