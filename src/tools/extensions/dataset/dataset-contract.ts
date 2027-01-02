import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { ensureDatasetContract } from '../../../wikis/extensions/libresciencetools/datasetContract.ts';

const inputSchema = {} as const;

export const datasetContract: Tool<typeof inputSchema> = {
	name: 'dataset-contract',
	description:
		'Reports the curated-dataset contract the server validates against for the targeted wiki: the manifest contract version, its hash, whether the entry came from a live fetch or the last-known-good cache fallback (source=live|stale) and when it was fetched. The contract is fetched live from the wiki (action=libresciencetools-dataset-contract); use this to see which schema dataset-upsert validated against.',
	inputSchema,
	annotations: {
		title: 'Report the active dataset contract',
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: true,
	},
	failureVerb: 'read the dataset contract',

	async handle(_args, ctx: ToolContext): Promise<CallToolResult> {
		const resolved = await ensureDatasetContract(ctx);
		if (!resolved.ok) {
			return ctx.format.error('upstream_failure', resolved.message);
		}
		const entry = resolved.entry;
		return ctx.format.ok({
			manifest_version: entry.manifestVersion,
			hash: entry.hash,
			source: entry.status,
			fetched_at: new Date(entry.fetchedAt).toISOString(),
		});
	},
};
