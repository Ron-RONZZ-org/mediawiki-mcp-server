import { Mwn } from 'mwn';
import type { Config } from '../config/loadConfig.ts';
import { makeApiRequest } from '../outbound/httpFetch.ts';
import { getRuntimeToken } from '../runtime/requestContext.ts';
import { runExecSecret } from './execSecret.ts';
import { WikiRegistryImpl, type WikiRegistry } from './wikiRegistry.ts';
import { UploadDirsImpl, type UploadDirs } from './uploadDirs.ts';
import { MediaDirsImpl, type MediaDirs } from './mediaDirs.ts';
import { MwnProviderImpl, type MwnProvider } from './mwnProvider.ts';
import { WikiProbeImpl, type WikiProbe } from './wikiProbe.ts';

export interface AppState {
	readonly wikiRegistry: WikiRegistry;
	readonly defaultWikiKey: string;
	/** Server-wide default for the `humanForm` argument, from config. */
	readonly humanFormDefault: boolean;
	readonly uploadDirs: UploadDirs;
	readonly mediaDirs: MediaDirs;
	readonly mwnProvider: MwnProvider;
	readonly wikiProbe: WikiProbe;
}

export function createAppState(config: Config): AppState {
	const wikiRegistry = new WikiRegistryImpl(config.wikis, config.allowWikiManagement !== false);
	const uploadDirs = new UploadDirsImpl(config.uploadDirs);
	const mediaDirs = new MediaDirsImpl(config.mediaDirs);
	const mwnProvider = new MwnProviderImpl(
		wikiRegistry,
		getRuntimeToken,
		(options) => new Mwn(options),
		runExecSecret,
	);
	const wikiProbe = new WikiProbeImpl(wikiRegistry, mwnProvider, makeApiRequest);
	return {
		wikiRegistry,
		defaultWikiKey: config.defaultWiki,
		humanFormDefault: config.humanForm === true,
		uploadDirs,
		mediaDirs,
		mwnProvider,
		wikiProbe,
	};
}
