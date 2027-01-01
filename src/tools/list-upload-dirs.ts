import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../runtime/tool.ts';
import type { SharedContext } from '../runtime/context.ts';

export const listUploadDirs: Tool<Record<string, never>, SharedContext> = {
	name: 'list-upload-dirs',
	description:
		'Lists the absolute directory roots this server accepts a local file path from: the `filepath` argument of upload-file and update-file, `accessFile.filepath` of source-add, and the file paths of dataset-upsert, lego-publish and render-svg. Any path outside these roots is refused, so call this before choosing a path to upload or attach. An empty list means uploads are disabled on this server (no upload directories configured).',
	inputSchema: {},
	annotations: {
		title: 'List upload directories',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	},
	wikiScoped: false,
	failureVerb: 'list upload directories',

	async handle(_args, ctx: SharedContext): Promise<CallToolResult> {
		const uploadDirs = [...ctx.uploadDirs.list()];
		return ctx.format.ok({ uploadDirs, uploadsEnabled: uploadDirs.length > 0 });
	},
};
