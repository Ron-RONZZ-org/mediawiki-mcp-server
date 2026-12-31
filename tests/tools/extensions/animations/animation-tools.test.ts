import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { hashText } from '../../../../src/services/contentSource.ts';
import { createMockMwn } from '../../../helpers/mock-mwn.ts';
import { fakeContext } from '../../../helpers/fakeContext.ts';
import { toolArgs } from '../../../helpers/toolArgs.ts';
import { assertStructuredData } from '../../../helpers/structuredResult.ts';
import { createAnimation } from '../../../../src/tools/extensions/animations/create-animation.ts';
import { updateAnimation } from '../../../../src/tools/extensions/animations/update-animation.ts';

const CREATED = {
	content: {
		entityId: 'Q777',
		pageTitle: 'Animation:PolymerBasics/Newman',
		pageRevisionId: 12,
		missingAuthorship: '1',
		created: '1',
	},
};

const UPDATED = {
	content: {
		entityId: 'Q777',
		pageTitle: 'Animation:PolymerBasics/Newman',
		pageRevisionId: 13,
		missingAuthorship: '',
		updated: '1',
	},
};

const baseEdit = fakeContext().edit;

function contextWith(result: unknown = CREATED) {
	const submit = vi.fn().mockResolvedValue(result);
	const mock = createMockMwn({ request: vi.fn(() => ({})) });
	const ctx = fakeContext({ mwn: async () => mock as never, edit: { ...baseEdit, submit } });
	return { ctx, submit };
}

describe('create-animation', () => {
	it('forwards the page, the document and the facts to action=addanimation', async () => {
		const { ctx, submit } = contextWith();

		const result = await createAnimation.handle(
			toolArgs(createAnimation, {
				page: 'PolymerBasics/Newman',
				content: '<!DOCTYPE html><html><body></body></html>',
				author: 'DoITPoMS, University of Cambridge',
				sourceUrl: 'https://example.org/tlp',
				year: '2026',
				license: 'Q34',
				topic: 'Q4395, Q4404',
			}),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'addanimation',
			page: 'PolymerBasics/Newman',
			content: '<!DOCTYPE html><html><body></body></html>',
			author: 'DoITPoMS, University of Cambridge',
			sourceUrl: 'https://example.org/tlp',
			year: '2026',
			license: 'Q34',
			topic: 'Q4395, Q4404',
		});
		expect(assertStructuredData(result)).toMatchObject({
			pageTitle: 'Animation:PolymerBasics/Newman',
			entityId: 'Q777',
			pageRevisionId: 12,
			missingAuthorship: true,
			created: true,
		});
	});

	it('omits blank optional fields', async () => {
		const { ctx, submit } = contextWith();

		await createAnimation.handle(
			toolArgs(createAnimation, {
				page: 'X',
				content: '<html></html>',
				author: '',
				license: '',
			}),
			ctx,
		);

		const params = submit.mock.calls[0][1];
		expect(params.author).toBeUndefined();
		expect(params.license).toBeUndefined();
	});

	it('reports a lost response as an invalid input instead of a success', async () => {
		const { ctx } = contextWith({});

		const result = await createAnimation.handle(
			toolArgs(createAnimation, { page: 'X', content: '<html></html>' }),
			ctx,
		);

		expect(result.isError).toBe(true);
	});
});

describe('update-animation', () => {
	it('sends update=1 and the clear list', async () => {
		const { ctx, submit } = contextWith(UPDATED);

		const result = await updateAnimation.handle(
			toolArgs(updateAnimation, {
				page: 'PolymerBasics/Newman',
				license: 'Q34',
				clear: ['author', 'sourceUrl'],
			}),
			ctx,
		);

		expect(submit.mock.calls[0][1]).toMatchObject({
			action: 'addanimation',
			update: '1',
			page: 'PolymerBasics/Newman',
			license: 'Q34',
			clear: 'author,sourceUrl',
		});
		expect(assertStructuredData(result)).toMatchObject({
			pageTitle: 'Animation:PolymerBasics/Newman',
			entityId: 'Q777',
			missingAuthorship: false,
			updated: true,
		});
	});

	it('keeps the page content when none is supplied', async () => {
		const { ctx, submit } = contextWith(UPDATED);

		await updateAnimation.handle(toolArgs(updateAnimation, { page: 'X', author: 'Ada' }), ctx);

		expect(submit.mock.calls[0][1].content).toBeUndefined();
	});

	describe('sourcePath', () => {
		afterEach(() => {
			vi.unstubAllEnvs();
		});

		it('reads the animation document from a file and echoes its hash', async () => {
			const root = fs.mkdtempSync(path.join(os.tmpdir(), 'animation-source-'));
			const file = path.join(root, 'index.html');
			fs.writeFileSync(file, '<!DOCTYPE html><html><body></body></html>');
			vi.stubEnv('MCP_CONTENT_ROOTS', root);
			const { ctx, submit } = contextWith();

			const result = await createAnimation.handle(
				toolArgs(createAnimation, { page: 'PolymerBasics/Newman', sourcePath: file }),
				ctx,
			);

			expect(submit.mock.calls[0][1].content).toBe('<!DOCTYPE html><html><body></body></html>');
			expect(submit.mock.calls[0][1].sourcePath).toBeUndefined();
			expect(assertStructuredData(result).contentSha256).toBe(
				hashText('<!DOCTYPE html><html><body></body></html>').sha256,
			);
			fs.rmSync(root, { recursive: true, force: true });
		});

		it('refuses content and sourcePath together', async () => {
			const { ctx, submit } = contextWith();

			const result = await createAnimation.handle(
				toolArgs(createAnimation, {
					page: 'X',
					content: '<html></html>',
					sourcePath: '/veramiko/x.html',
				}),
				ctx,
			);

			expect(result.isError).toBe(true);
			expect(submit).not.toHaveBeenCalled();
		});
	});
});
