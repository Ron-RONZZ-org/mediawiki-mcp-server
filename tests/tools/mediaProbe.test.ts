import { describe, it, expect } from 'vitest';
import { probeMedia } from '../../src/tools/mediaProbe.ts';

const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
	Buffer.from([0, 0, 0, 13]),
	Buffer.from('IHDR', 'latin1'),
	Buffer.from([0, 0, 0x01, 0x2c]), // width 300
	Buffer.from([0, 0, 0, 0x64]), // height 100
]);

function gif(width: number, height: number): Buffer {
	const buf = Buffer.alloc(10);
	buf.write('GIF89a', 0, 'latin1');
	buf.writeUInt16LE(width, 6);
	buf.writeUInt16LE(height, 8);
	return buf;
}

function jpeg(width: number, height: number): Buffer {
	return Buffer.concat([
		Buffer.from([0xff, 0xd8]),
		// APP0, length 16, then 14 bytes of payload
		Buffer.from([0xff, 0xe0, 0x00, 0x10]),
		Buffer.from('JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00', 'latin1'),
		// SOF0, length 17: precision, height, width
		Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]),
		Buffer.from([(height >> 8) & 0xff, height & 0xff]),
		Buffer.from([(width >> 8) & 0xff, width & 0xff]),
		Buffer.from([0x03]),
	]);
}

function webpVp8x(width: number, height: number): Buffer {
	const buf = Buffer.alloc(30);
	buf.write('RIFF', 0, 'latin1');
	buf.writeUInt32LE(22, 4);
	buf.write('WEBP', 8, 'latin1');
	buf.write('VP8X', 12, 'latin1');
	buf.writeUInt32LE(10, 16);
	buf.writeUIntLE(width - 1, 24, 3);
	buf.writeUIntLE(height - 1, 27, 3);
	return buf;
}

describe('probeMedia', () => {
	it('reads PNG dimensions from IHDR', () => {
		expect(probeMedia(PNG)).toEqual({
			mime: 'image/png',
			extension: 'png',
			width: 300,
			height: 100,
		});
	});

	it('reads GIF dimensions', () => {
		expect(probeMedia(gif(640, 480))).toEqual({
			mime: 'image/gif',
			extension: 'gif',
			width: 640,
			height: 480,
		});
	});

	it('reads JPEG dimensions from the SOF segment', () => {
		expect(probeMedia(jpeg(1280, 720))).toEqual({
			mime: 'image/jpeg',
			extension: 'jpg',
			width: 1280,
			height: 720,
		});
	});

	it('reads VP8X WebP dimensions', () => {
		expect(probeMedia(webpVp8x(800, 600))).toEqual({
			mime: 'image/webp',
			extension: 'webp',
			width: 800,
			height: 600,
		});
	});

	it('refuses an SVG document', () => {
		expect(probeMedia(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
	});

	it('refuses an HTML description page', () => {
		expect(
			probeMedia(Buffer.from('<!doctype html><html><body>File:Foo</body></html>')),
		).toBeUndefined();
	});

	it('refuses an ISO-BMFF container that is not AVIF', () => {
		const mp4 = Buffer.alloc(16);
		mp4.write('ftyp', 4, 'latin1');
		mp4.write('isom', 8, 'latin1');
		expect(probeMedia(mp4)).toBeUndefined();
	});
});
