import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { z } from 'zod';
import type { CallToolResult, ImageContent, TextContent } from '@modelcontextprotocol/server';
import type { Tool } from '../runtime/tool.ts';
import type { SharedContext } from '../runtime/context.ts';
import {
	fetchFileBytes,
	FileTooLargeError,
	HttpStatusError,
	RequestFailedError,
} from '../outbound/httpFetch.ts';
import { SsrfValidationError } from '../outbound/ssrfGuard.ts';
import { MediaDirError } from '../wikis/mediaDirs.ts';
import { probeMedia } from './mediaProbe.ts';

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const HARD_MAX_BYTES = 100 * 1024 * 1024;
/** Above this the bytes are not sent back as a preview image block. */
const PREVIEW_MAX_BYTES = 512 * 1024;

function resolveMaxBytes(): number {
	const raw = process.env.MCP_MEDIA_MAX_BYTES;
	if (raw === undefined || raw === '') {
		return DEFAULT_MAX_BYTES;
	}
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0
		? Math.min(parsed, HARD_MAX_BYTES)
		: DEFAULT_MAX_BYTES;
}

/** A file-name-safe stem from the URL's last path segment. */
function stemFromUrl(url: string): string {
	let last = '';
	try {
		last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
	} catch {
		last = basename(url);
	}
	const withoutExtension = last.replace(/\.[a-z0-9]{1,5}$/i, '');
	const safe = withoutExtension.replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '');
	return safe.slice(0, 60) || 'image';
}

const inputSchema = {
	url: z
		.string()
		.url()
		.describe(
			'Direct URL of the image bytes (e.g. a Wikimedia upload.wikimedia.org URL or the thumbUrl/fileUrl returned by image-search). A Commons /wiki/File:… description page is HTML, not the image: pass the file URL instead.',
		),
	filename: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Bare file name to write (no directories). Defaults to <url-stem>-<content-hash>.<ext>. Re-using a name that already exists is refused.',
		),
	max_bytes: z
		.number()
		.int()
		.positive()
		.optional()
		.describe(
			'Refuse a download larger than this many bytes. Defaults to MCP_MEDIA_MAX_BYTES or 20 MB; hard ceiling 100 MB.',
		),
} as const;

export const fetchMedia: Tool<typeof inputSchema, SharedContext> = {
	name: 'fetch-media',
	description:
		'Downloads a raster image from a URL into the server media directory and returns its path, MIME type, byte size and pixel dimensions (plus a preview image when small). Pass the returned path to the drawing tools (svg-mcp add_image(path=…, max_px=…)) to embed it in a figure, or to render-svg. Only PNG/JPEG/GIF/WebP/AVIF are accepted — SVG is refused (an SVG document cannot be embedded; import and redraw it). The URL is fetched server-side, behind an SSRF guard; private addresses are refused. For Wikimedia Commons prefer the thumbUrl from image-search (a width-limited rendition) over the full-size original.',
	inputSchema,
	annotations: {
		title: 'Fetch media',
		readOnlyHint: false,
		destructiveHint: false,
		// Writes a content-addressed file; downloading the same URL twice yields
		// the same path.
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'fetch media',
	target: (a) => a.url,
	wikiScoped: false,

	async handle({ url, filename, max_bytes }, ctx): Promise<CallToolResult> {
		const maxBytes = Math.min(max_bytes ?? resolveMaxBytes(), HARD_MAX_BYTES);

		let bytes: Buffer;
		try {
			bytes = await fetchFileBytes(url, { maxBytes });
		} catch (error) {
			if (error instanceof SsrfValidationError) {
				return ctx.format.invalidInput(
					`The URL is not reachable by this server: ${error.message}. Only public http(s) hosts are fetched.`,
				);
			}
			if (error instanceof FileTooLargeError) {
				return ctx.format.invalidInput(
					`The download exceeds the ${maxBytes}-byte limit (${error.message}). Use a smaller rendition — for Wikimedia Commons pass the thumbUrl from image-search, or raise max_bytes.`,
				);
			}
			if (error instanceof HttpStatusError) {
				return ctx.format.error('upstream_failure', error.message);
			}
			if (error instanceof RequestFailedError) {
				return ctx.format.error('upstream_failure', error.message);
			}
			throw error;
		}

		const probe = probeMedia(bytes);
		if (probe === undefined) {
			return ctx.format.invalidInput(
				'The URL did not return an embeddable raster image (PNG, JPEG, GIF, WebP or AVIF). ' +
					'An SVG, an HTML description page or a link shortener is refused: pass the direct file URL, ' +
					'and for a Commons SVG import and redraw it instead of embedding it.',
			);
		}

		const sha256 = createHash('sha256').update(bytes).digest('hex');
		const name = filename ?? `${stemFromUrl(url)}-${sha256.slice(0, 8)}.${probe.extension}`;

		let path: string;
		try {
			path = await ctx.mediaDirs.write(name, bytes);
		} catch (error) {
			if (error instanceof MediaDirError) {
				return ctx.format.invalidInput(error.message);
			}
			throw error;
		}

		const dimensions =
			probe.width !== undefined ? `${probe.width}×${probe.height} px` : 'dimensions unknown';
		const payload = {
			path,
			filename: name,
			mime: probe.mime,
			bytes: bytes.length,
			sha256,
			...(probe.width !== undefined ? { width: probe.width, height: probe.height } : {}),
			sourceUrl: url,
		};
		const caption: TextContent = {
			type: 'text',
			text:
				`Fetched ${probe.mime} • ${dimensions} • ${Math.max(1, Math.round(bytes.length / 1024))} KB\n` +
				`path: ${path}\n` +
				`Embed it with svg-mcp add_image(path="${path}", max_px=…, x=…, y=…, width=…, height=…); ` +
				`keep the aspect ratio ${probe.width !== undefined ? `${probe.width}:${probe.height}` : 'of the source'}. ` +
				`Record the source ${url} in the figure's credit and on the File page.`,
		};
		if (bytes.length <= PREVIEW_MAX_BYTES) {
			const image: ImageContent = {
				type: 'image',
				data: bytes.toString('base64'),
				mimeType: probe.mime,
			};
			return { content: [caption, image], structuredContent: payload };
		}
		return { content: [caption], structuredContent: payload };
	},
};
