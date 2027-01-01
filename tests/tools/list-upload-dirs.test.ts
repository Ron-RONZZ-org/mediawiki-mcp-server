import { describe, it, expect } from 'vitest';
import { listUploadDirs } from '../../src/tools/list-upload-dirs.ts';
import { UploadDirsImpl } from '../../src/wikis/uploadDirs.ts';
import { dispatch } from '../../src/runtime/dispatcher.ts';
import { fakeContext } from '../helpers/fakeContext.ts';
import { assertStructuredData } from '../helpers/structuredResult.ts';

describe('list-upload-dirs', () => {
	it('lists the configured upload roots', async () => {
		const ctx = fakeContext({
			uploadDirs: new UploadDirsImpl(['/downloads', '/veramiko']),
		});

		const data = assertStructuredData(await dispatch(listUploadDirs, ctx)({} as never));

		expect(data.uploadDirs).toEqual(['/downloads', '/veramiko']);
		expect(data.uploadsEnabled).toBe(true);
	});

	it('reports an empty list when uploads are disabled', async () => {
		const ctx = fakeContext({ uploadDirs: new UploadDirsImpl([]) });

		const data = assertStructuredData(await dispatch(listUploadDirs, ctx)({} as never));

		expect(data.uploadDirs).toEqual([]);
		expect(data.uploadsEnabled).toBe(false);
	});
});
