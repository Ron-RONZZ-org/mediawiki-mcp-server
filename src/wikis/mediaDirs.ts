import { writeFile } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';

/** Raised when fetched bytes cannot be written into a configured media directory. */
export class MediaDirError extends Error {
	public constructor(message: string) {
		super(message);
		this.name = 'MediaDirError';
	}
}

export interface MediaDirs {
	list(): readonly string[];
	/**
	 * Writes `bytes` to `filename` inside the FIRST configured directory and
	 * returns the absolute path. `filename` is a single path segment; anything
	 * that could escape the directory is rejected.
	 */
	write(filename: string, bytes: Buffer): Promise<string>;
}

export class MediaDirsImpl implements MediaDirs {
	public constructor(private readonly dirs: readonly string[]) {}

	public list(): readonly string[] {
		return this.dirs;
	}

	public async write(filename: string, bytes: Buffer): Promise<string> {
		if (this.dirs.length === 0) {
			throw new MediaDirError(
				'media downloads are disabled on this server (no media directories configured). ' +
					'Ask the operator to set MCP_MEDIA_DIRS or "mediaDirs" in config.json; ' +
					'this is not something the model can fix by retrying.',
			);
		}
		if (
			filename === '' ||
			filename !== basename(filename) ||
			filename === '.' ||
			filename === '..'
		) {
			throw new MediaDirError(
				'provide a bare file name (no directories, no ".."): the file is written into the configured media directory.',
			);
		}
		const dir = this.dirs[0];
		const target = join(dir, filename);
		if (!target.startsWith(dir + sep)) {
			throw new MediaDirError(`file name "${filename}" would escape the media directory.`);
		}
		// `wx` keeps an existing file intact: the caller names the file after its
		// content hash, so an existing one already holds the same bytes.
		await writeFile(target, bytes, { flag: 'wx' });
		return target;
	}
}
