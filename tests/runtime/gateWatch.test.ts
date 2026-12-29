import { describe, it, expect, vi, afterEach } from 'vitest';
import { watchGates } from '../../src/runtime/gateWatch.ts';
import { enabledToolNames, type ReconcileDeps } from '../../src/runtime/reconcile.ts';
import type { WikiConfig } from '../../src/config/loadConfig.ts';
import type { WikiRegistry } from '../../src/wikis/wikiRegistry.ts';
import type { WikiProbe } from '../../src/wikis/wikiProbe.ts';
import type { ExtensionPack } from '../../src/tools/extensions/types.ts';

const baseWiki: WikiConfig = {
	sitename: 'Test',
	server: 'https://test.wiki',
	articlepath: '/wiki',
	scriptpath: '/w',
};

const registry: WikiRegistry = {
	getAll: () => ({ a: baseWiki }),
	get: (key: string) => (key === 'a' ? baseWiki : undefined),
	add: () => {},
	remove: () => {},
	isManagementAllowed: () => true,
};

// One extension pack with one tool, so the offered set is small enough to
// assert on exactly.
// oxlint-disable-next-line typescript/no-explicit-any
const pack: ExtensionPack = {
	id: 'test',
	extensionNames: ['TestExtension'],
	tools: [{ name: 'test-tool' } as any],
};

// A probe whose answer each test flips, plus the spy itself for call counts.
function probeReporting(
	extensions: () => string[],
	reachable: () => boolean,
): { probe: WikiProbe; inspect: ReturnType<typeof vi.fn> } {
	const inspect = vi.fn(async () => ({
		reachable: reachable(),
		extensions: new Set(extensions()),
	}));
	return { probe: { inspect, invalidate: vi.fn() }, inspect };
}

function deps(wikiProbe: WikiProbe): ReconcileDeps {
	return {
		wikiRegistry: registry,
		transport: 'http',
		wikiProbe,
		extensionPacks: [pack],
		descriptors: [{ name: 'test-tool' }, { name: 'core-tool' }],
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe('watchGates', () => {
	it('reports nothing while the offered set stays the same', async () => {
		vi.useFakeTimers();
		const { probe } = probeReporting(
			() => ['TestExtension'],
			() => true,
		);
		const onChange = vi.fn();
		const watch = watchGates(deps(probe), onChange, 1000);

		await vi.advanceTimersByTimeAsync(5000);

		expect(onChange).not.toHaveBeenCalled();
		watch.stop();
	});

	it('reports once when a failing probe recovers and the extension tool comes back', async () => {
		vi.useFakeTimers();
		let extensions: string[] = [];
		let reachable = false;
		const { probe } = probeReporting(
			() => extensions,
			() => reachable,
		);
		const onChange = vi.fn();
		const watch = watchGates(deps(probe), onChange, 1000);

		// First pass records the set the server started with.
		await vi.advanceTimersByTimeAsync(0);
		expect(onChange).not.toHaveBeenCalled();

		// The wiki answers again: the extension tool is offered once more.
		extensions = ['TestExtension'];
		reachable = true;
		await vi.advanceTimersByTimeAsync(1000);
		expect(onChange).toHaveBeenCalledTimes(1);

		// No further changes to announce.
		await vi.advanceTimersByTimeAsync(3000);
		expect(onChange).toHaveBeenCalledTimes(1);
		watch.stop();
	});

	it('stops evaluating after stop()', async () => {
		vi.useFakeTimers();
		const { probe, inspect } = probeReporting(
			() => ['TestExtension'],
			() => true,
		);
		const watch = watchGates(deps(probe), () => {}, 1000);
		await vi.advanceTimersByTimeAsync(0);
		const callsBefore = inspect.mock.calls.length;

		watch.stop();
		await vi.advanceTimersByTimeAsync(10_000);

		expect(inspect.mock.calls.length).toBe(callsBefore);
	});
});

describe('enabledToolNames', () => {
	it('follows the probe: the extension tool is offered only while the wiki reports its extension', async () => {
		const { probe: withExtension } = probeReporting(
			() => ['TestExtension'],
			() => true,
		);
		const { probe: withoutExtension } = probeReporting(
			() => [],
			() => true,
		);

		expect([...(await enabledToolNames(deps(withExtension)))].sort()).toEqual([
			'core-tool',
			'test-tool',
		]);
		expect([...(await enabledToolNames(deps(withoutExtension)))].sort()).toEqual(['core-tool']);
	});
});
