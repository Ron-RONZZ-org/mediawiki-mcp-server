/**
 * Content sniffing for `fetch-media`.
 *
 * A caller pastes any URL — a Wikimedia description page, a redirect, an
 * HTML error page disguised as .png. The bytes are what decide: only the
 * raster formats MediaWiki accepts inside an uploaded SVG's `data:` URI
 * (`gif`, `jpeg`, `png`, `webp`, `avif`) are served, and the pixel
 * dimensions are read from the header so the caller can size the image
 * without a second round trip. SVG is deliberately rejected: an embedded
 * SVG document is refused by both `validate_svg` and MediaWiki, so a
 * Commons SVG has to be imported and redrawn, not embedded.
 */

export interface MediaProbe {
	readonly mime: 'image/gif' | 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';
	readonly extension: 'gif' | 'jpg' | 'png' | 'webp' | 'avif';
	readonly width?: number;
	readonly height?: number;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_BRANDS = new Set(['WEBP']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

/** The probe for `bytes`, or undefined when the bytes are not an embeddable raster. */
export function probeMedia(bytes: Buffer): MediaProbe | undefined {
	if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_MAGIC)) {
		return {
			mime: 'image/png',
			extension: 'png',
			width: bytes.readUInt32BE(16),
			height: bytes.readUInt32BE(20),
		};
	}
	if (bytes.length >= 10) {
		const signature = bytes.toString('latin1', 0, 6);
		if (signature === 'GIF87a' || signature === 'GIF89a') {
			return {
				mime: 'image/gif',
				extension: 'gif',
				width: bytes.readUInt16LE(6),
				height: bytes.readUInt16LE(8),
			};
		}
	}
	if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		const size = jpegSize(bytes);
		return {
			mime: 'image/jpeg',
			extension: 'jpg',
			...(size === undefined ? {} : size),
		};
	}
	if (
		bytes.length >= 16 &&
		bytes.toString('latin1', 0, 4) === 'RIFF' &&
		WEBP_BRANDS.has(bytes.toString('latin1', 8, 12))
	) {
		const size = webpSize(bytes);
		return {
			mime: 'image/webp',
			extension: 'webp',
			...(size === undefined ? {} : size),
		};
	}
	if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp') {
		if (AVIF_BRANDS.has(bytes.toString('latin1', 8, 12))) {
			return { mime: 'image/avif', extension: 'avif' };
		}
	}
	return undefined;
}

/** Width/height from the SOF segment of a JPEG. */
function jpegSize(bytes: Buffer): { width: number; height: number } | undefined {
	let offset = 2;
	while (offset + 9 < bytes.length) {
		if (bytes[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		const marker = bytes[offset + 1];
		// Standalone markers carry no length field.
		if (
			marker === 0xd8 ||
			marker === 0xd9 ||
			(marker >= 0xd0 && marker <= 0xd7) ||
			marker === 0x01
		) {
			offset += 2;
			continue;
		}
		const length = bytes.readUInt16BE(offset + 2);
		if (length < 2) {
			return undefined;
		}
		// SOF0–SOF15, excluding DHT (0xc4), JPG (0xc8) and DAC (0xcc).
		const isStartOfFrame =
			marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
		if (isStartOfFrame) {
			return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
		}
		offset += 2 + length;
	}
	return undefined;
}

/** Width/height from a WebP's VP8X, VP8 or VP8L chunk. */
function webpSize(bytes: Buffer): { width: number; height: number } | undefined {
	if (bytes.length < 30) {
		return undefined;
	}
	const chunk = bytes.toString('latin1', 12, 16);
	if (chunk === 'VP8X') {
		const width = 1 + bytes.readUIntLE(24, 3);
		const height = 1 + bytes.readUIntLE(27, 3);
		return { width, height };
	}
	if (chunk === 'VP8 ') {
		const width = bytes.readUInt16LE(26) & 0x3fff;
		const height = bytes.readUInt16LE(28) & 0x3fff;
		return { width, height };
	}
	if (chunk === 'VP8L' && bytes[20] === 0x2f) {
		const bits = bytes.readUInt32LE(21);
		return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
	}
	return undefined;
}
