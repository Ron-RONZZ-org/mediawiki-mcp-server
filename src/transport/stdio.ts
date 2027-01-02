#!/usr/bin/env node

import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { logger } from '../runtime/logger.ts';
import { createServer } from '../server.ts';
import { emitStartupBanner } from '../runtime/banner.ts';
import { createSharedContext } from '../runtime/createContext.ts';
import { registerShutdownHandlers } from '../runtime/shutdown.ts';
import { loadConfigFromFile } from '../config/loadConfig.ts';
import { createAppState } from '../wikis/state.ts';
import {
	initFieldContractCache,
	primeFieldContracts,
} from '../wikis/extensions/libresciencetools/fieldContract.ts';
import {
	initDatasetContractCache,
	primeDatasetContracts,
} from '../wikis/extensions/libresciencetools/datasetContract.ts';
import { readAuthPolicy } from '../runtime/authShape.ts';
import { StdioSignIn } from '../auth/stdioSignIn.ts';
import { readMetrics } from '../runtime/metrics.ts';

async function main(): Promise<void> {
	const config = loadConfigFromFile();
	const state = createAppState(config);
	const auth = readAuthPolicy(process.env, 'stdio', null, new StdioSignIn());
	emitStartupBanner(
		{ transport: 'stdio' },
		{
			wikiRegistry: state.wikiRegistry,
			defaultWikiKey: state.defaultWikiKey,
			uploadDirs: state.uploadDirs,
			mediaDirs: state.mediaDirs,
			auth,
		},
	);
	const ctx = createSharedContext({
		logger,
		state,
		auth,
		metrics: readMetrics(process.env, 'stdio'),
	});

	// The field-contract cache is disk-backed: startup fails when its directory
	// is not writable, and the last-known-good contracts are available before
	// the first tools/list. A live refresh runs now, bounded so an unreachable
	// wiki cannot hold the stdio connection hostage.
	initFieldContractCache();
	initDatasetContractCache();
	await Promise.all([primeFieldContracts(ctx), primeDatasetContracts(ctx)]);

	// serveStdio owns the connection: the opening exchange pins the era, one
	// instance from the factory serves the connection's lifetime, and on a
	// modern-pinned connection the entry rewrites outbound change
	// notifications onto its subscriptions/listen streams — so the default
	// change publisher in createServer covers both eras here.
	// One instance serves the connection's lifetime, so it owns the gate watcher:
	// a wiki that was unreachable at connect time must not keep the extension
	// tools off for the whole session.
	const handle = serveStdio(() => createServer(ctx, { watchGates: true }), {
		onerror: (error) => logger.error(`stdio serving error: ${error.message}`),
	});

	// Stdio has no in-flight queue, so grace doesn't apply — log graceMs: 0
	// to make that explicit in the shutdown event.
	registerShutdownHandlers({
		transport: 'stdio',
		graceMs: 0,
		stdioTransport: handle,
	});
}

main().catch((error) => {
	// Bootstrap fail-safe: see the equivalent block in src/index.ts. Logger
	// module not used here intentionally so a logger import failure can't
	// suppress this path. Exit cleanly instead of re-throwing — `throw` from
	// inside .catch creates a detached promise chain that fires as an
	// unhandled-rejection warning on top of our own message.
	console.error('Server error:', error);
	process.exit(1);
});
