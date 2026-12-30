/**
 * The MediaWiki extension name this server's tools integrate with.
 *
 * The extension was renamed from `EmbeddableContent` to `LibreScienceTools`;
 * the transitional acceptance of the legacy name in siteinfo was removed once
 * every configured wiki ran the renamed extension.
 */
export const LIBRESCIENCETOOLS_EXTENSION = 'LibreScienceTools';

/** Every siteinfo extension name that proves the packs apply to a wiki. */
export const LIBRESCIENCETOOLS_EXTENSION_NAMES: readonly string[] = [LIBRESCIENCETOOLS_EXTENSION];
