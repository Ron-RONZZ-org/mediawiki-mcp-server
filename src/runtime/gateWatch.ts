import { errorMessage } from '../errors/errorMessage.ts';
import { logger } from './logger.ts';
import { enabledToolNames, type ReconcileDeps } from './reconcile.ts';

/**
 * How often the offered tool set is re-evaluated. Every pass reads the probe's
 * cache — a hit costs nothing; a wiki whose failure TTL has expired is
 * re-probed here, which is the point.
 */
export const GATE_WATCH_INTERVAL_MS = 15_000;

export interface GateWatch {
	stop(): void;
}

/**
 * Re-evaluates the tool gates on a timer and reports when the offered set
 * changes.
 *
 * The gates are otherwise evaluated only when an MCP server instance is built
 * (per HTTP request) and when add-wiki / remove-wiki runs. A client lists
 * tools once per connection, so a probe that was failing while it connected
 * (a rate-limited wiki, a slow host) left it with the shorter list for the
 * life of the connection, even after the wiki answered again. The watcher
 * closes that gap: the first pass records the set the server started with, and
 * any later change — the probe recovering and flipping the extension tools
 * back on — calls `onChange`, which announces it (tools/list_changed) or
 * re-gates a live instance.
 */
export function watchGates(
	deps: ReconcileDeps,
	onChange: () => void,
	intervalMs: number = GATE_WATCH_INTERVAL_MS,
): GateWatch {
	let announced: string | undefined;
	let busy = false;

	const offeredSignature = async (): Promise<string> =>
		[...(await enabledToolNames(deps))].sort().join('\n');

	const pass = async (): Promise<void> => {
		if (busy) {
			return;
		}
		busy = true;
		try {
			const current = await offeredSignature();
			if (announced !== undefined && current !== announced) {
				logger.info('Offered tool set changed with the wiki probe state; announcing it');
				onChange();
			}
			announced = current;
		} catch (error) {
			logger.warning('Gate watch pass failed', { error: errorMessage(error) });
		} finally {
			busy = false;
		}
	};

	void pass();
	const timer = setInterval(() => {
		void pass();
	}, intervalMs);
	// A watcher must never keep a short-lived process (a stdio client's server)
	// alive on its own.
	timer.unref();

	return {
		stop: (): void => {
			clearInterval(timer);
		},
	};
}
