/**
 * The MediaWiki extension name this server's tools integrate with.
 *
 * The extension was renamed from `EmbeddableContent` to `LibreScienceTools`.
 * A wiki keeps reporting its installed extension name in siteinfo, so packs
 * accept both during the transition; `EmbeddableContent` is dropped once every
 * configured wiki runs the renamed extension.
 */
export const LIBRESCIENCETOOLS_EXTENSION = 'LibreScienceTools';

/** Legacy extension name, accepted while the wiki rename rolls out. */
export const LEGACY_LIBRESCIENCETOOLS_EXTENSION = 'EmbeddableContent';

/** Every siteinfo extension name that proves the packs apply to a wiki. */
export const LIBRESCIENCETOOLS_EXTENSION_NAMES: readonly string[] = [
	LIBRESCIENCETOOLS_EXTENSION,
	LEGACY_LIBRESCIENCETOOLS_EXTENSION,
];
