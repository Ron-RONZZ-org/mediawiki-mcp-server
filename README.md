# MediaWiki MCP Server
[![NPM Version](https://img.shields.io/npm/v/%40professional-wiki%2Fmediawiki-mcp-server?color=red)](https://www.npmjs.com/package/@professional-wiki/mediawiki-mcp-server) [![MIT licensed](https://img.shields.io/npm/l/%40professional-wiki%2Fmediawiki-mcp-server)](./LICENSE)

An MCP (Model Context Protocol) server that enables Large Language Model (LLM) clients to interact with any MediaWiki wiki.

## Features

### Tools

Every tool that operates on a wiki accepts an optional `wiki` argument naming the wiki to act on (the wiki-management and OAuth tools do not) — pass a wiki key (e.g. `en.wikipedia.org`) or the full `mcp://wikis/{wikiKey}` URI. Omit it to use the configured default wiki (see [Configuration](#configuration)). Each tool response reports the wiki the call ran against. Each successful response carries its payload as prose in `content` and as JSON in `structuredContent`; see [response channels](docs/tool-conventions.md#response-channels).

#### Page reads

| Name | Description |
|---|---|
| `compare-pages` | Diff two versions of a wiki page by revision, title, or supplied wikitext. |
| `get-category-members` | List members of a category (up to 500 per call, paginated via `continueFrom`). |
| `get-file-info` | Fetch a file's metadata (uploader, timestamp, size, MIME, URL, thumbnail) and `contentFormats` — the forms `get-file-content` can return for it (`image`, `source`, or both). |
| `get-file-content` | Fetch a file's content for model consumption. Omit `format` for automatic behaviour: raster images and SVG return image blocks, text-like files and PDFs return text. `format=image` requests a raster (SVG is rendered to PNG); `format=source` returns decoded SVG XML, text, or extracted PDF text; `format=both` returns every form the file supports. Non-renderable types (audio, video, binaries) error and point to `get-file-info`. |
| `get-file` (deprecated) | Compatibility alias of `get-file-info`; new calls should use `get-file-info`. |
| `get-file-text` | Returns the wiki's precomputed **Markdown extraction of a PDF** (Apache Tika text + OCR where the PDF has no text layer), with character count, extraction timestamp and a partial flag. Use it for reading a PDF instead of downloading and parsing/OCRing it; internal-use files obey the wiki's login gate. If no extraction exists yet, an operator can run the wiki's `maintenance/extractPdfText.php` backfill. |
| `get-file-data` (deprecated) | Compatibility alias of `get-file-content` with the old `image`/`text` interface; new calls should use `get-file-content`. |
| `get-links-here` | List pages that reference a wiki page — pages that link to it, embed it as a template, or display it as a file (select via `type`), including pages that reach it through a redirect. Up to 500 per call, paginated via `continueFrom`. |
| `export-page-to-file` | Export a page's wikitext source and/or rendered HTML to files in a local content root (`MCP_CONTENT_ROOTS`), always writing the numbered section outline alongside; returns the file paths, sizes, SHA-256 digests and the page metadata instead of the body. |
| `get-page-content` | Fetch a wiki page (wikitext source, rendered HTML, section outline, or metadata only). |
| `get-page-history` | List recent revisions of a wiki page. |
| `get-pages` | Fetch multiple wiki pages in one call (up to 50). |
| `get-recent-changes` | List recent change events across the wiki, filterable by timestamp, namespace, user, tag, type, and hide flags (up to 50 per call, paginated via `continue`). |
| `get-revision` | Fetch a specific revision of a page. |
| `get-site-info` | Get a wiki's key settings: MediaWiki version, content language, title-case rules, namespaces, installed extensions, license, and (optionally) statistics. |
| `image-search` | Search Wikimedia Commons for images (file page URL, direct + thumbnail URLs, dimensions, MIME, license, author, credit) — a wiki is not required. `thumb_width` asks for a specific rendition width to embed. |
| `fetch-media` | Download a raster image (PNG/JPEG/GIF/WebP/AVIF) from a URL into a configured **media directory** and return its path, MIME, byte size and pixel dimensions, plus a preview image when small. Server-side and SSRF-guarded; SVG and HTML pages are refused. Pair with `image-search` (fetch the `thumbUrl`) when building a figure. Off until `mediaDirs`/`MCP_MEDIA_DIRS` is set. |
| `list-wikis` | List every configured wiki — its key, sitename, server, whether it is read-only or the default, whether it is reachable, which extension-gated tools work on it, and, for an OAuth-configured wiki, its authorization server. Disabled when fewer than two wikis are configured. |
| `locate-html-comments` | Locate the HTML comments (`<!-- … -->`) in one or many wiki pages without returning the page source: page metadata, the sections that carry comments (numbered as `section=` addresses them, with each section's comment count), and each comment with its section, heading, 1-based line and marker-stripped text. Use instead of `get-page-content` / `get-pages` when you only need the comments (for example editorial advices). |
| `parse-wikitext` | Render wikitext to HTML without saving. Returns parse warnings, wikilinks, templates, and external URLs. |
| `search-page` | Search wiki page titles and contents (full-text). Searches the wiki's content namespaces unless given other namespace IDs. |
| `search-page-by-prefix` | Search page titles by prefix; namespace-style prefixes like `RonzzIT:` are resolved against the wiki's namespaces. |
| `whoami` | Report the identity the current session is authenticated as on the targeted wiki — username, whether it is anonymous, and group memberships (optionally user rights). |

#### SVG rendering

| Name | Description |
|---|---|
| `render-svg` | Rasterise SVG source to a PNG server-side, without reading or writing a wiki. Returns the rendered image block plus the rendered dimensions and the declared aspect ratio. Use it to inspect a generated figure (diagram, chart) before presenting or uploading it. Input is capped at 2 MB and 4096 px of rendered height. |

#### Page writes

| Name | Description | Permissions |
|---|---|---|
| `create-page` 🔐 | Create a new wiki page. On a Wikibase repository the result also reports `wikibaseItem` (the page's sitelinked Q-id, or null). | `Create, edit, and move pages` |
| `delete-page` 🔐 | Delete a wiki page. | `Delete pages, revisions, and log entries` |
| `move-page` 🔐 | Move (rename) a wiki page. | `Create, edit, and move pages` |
| `protect-page` 🔐 | Protect or unprotect a wiki page. | `Protect and unprotect pages` |
| `undelete-page` 🔐 | Undelete a wiki page. | `Delete pages, revisions, and log entries` |
| `update-file` 🔐 | Upload a new revision (or update only the semantic image facts with `factsOnly`) and replace/clear facts. | `Upload, replace, and move files` |
| `update-file-from-url` 🔐 | Upload a new revision of an existing file from a URL, optionally replacing/clearing its semantic image facts. | `Upload, replace, and move files` |
| `update-page` 🔐 | Update an existing wiki page: overwrite it, add to it, or rewrite one passage with `find-replace`. Section replaces are refused when the source would drop the heading or duplicate a sibling heading. On a Wikibase repository the result also reports `wikibaseItem` (the page's sitelinked Q-id, or null). | `Edit existing pages` |
| `upload-file` 🔐 | Upload a file to the wiki from local disk, optionally with semantic image facts (license/author/source). | `Upload new files` |
| `upload-file-from-url` 🔐 | Upload a file to the wiki from a URL, optionally with semantic image facts (license/author/source). | `Upload, replace, and move files` |

#### Wiki management

| Name | Description |
|---|---|
| `add-wiki` | Add a wiki as an MCP resource from its URL. Disabled when `allowWikiManagement` is `false`. |
| `remove-wiki` | Remove a wiki resource. Disabled when `allowWikiManagement` is `false` or fewer than two wikis are configured. |

#### OAuth

| Name | Description |
|---|---|
| `oauth-logout` | Remove stored OAuth tokens. Stdio only. |
| `oauth-status` | List stored OAuth tokens with scopes and expiry (no token values). Stdio only. |

#### Extension packs

Each pack's tools register only on wikis where its extension is installed.

**[NeoWiki](https://neowiki.ai/)**

| Name | Description |
|---|---|
| `neowiki-list-schemas` | List schemas (entity types) and their property counts. |
| `neowiki-get-schema` | Get one schema's property definitions, relations, and select options. |
| `neowiki-cypher-query` | Run a read-only Cypher query against the knowledge graph. |
| `neowiki-search-subjects` | Find subject IDs by name, in one schema or all. |
| `neowiki-get-subject` | Fetch one subject's structured data by ID. |
| `neowiki-get-page-subjects` | List the subjects attached to a wiki page. |
| `neowiki-create-subject` | Create a subject (main or other) on a page. Requires the `edit` right. |
| `neowiki-update-subject` | Replace a subject's label and statements. Requires the `edit` right. |
| `neowiki-delete-subject` | Delete a subject by ID. Requires the `edit` right. |
| `neowiki-set-main-subject` | Set or clear a page's main subject. Requires the `edit` right. |
| `neowiki-validate-subject` | Dry-run validate a proposed subject and return violations. |
| `neowiki-mint-subject-ids` | Mint unused subject IDs for dependent subjects written with their host. |

**[Semantic MediaWiki](https://www.mediawiki.org/wiki/Extension:Semantic_MediaWiki)**

| Name | Description |
|---|---|
| `smw-list-properties` | List Semantic MediaWiki properties with copy-paste templates for `smw-query`. |
| `smw-query` | Run a Semantic MediaWiki `#ask` query. |

**[Bucket](https://github.com/weirdgloop/mediawiki-extensions-Bucket)**

| Name | Description |
|---|---|
| `bucket-query` | Run a Bucket Lua query. |

**[Cargo](https://www.mediawiki.org/wiki/Extension:Cargo)**

| Name | Description |
|---|---|
| `cargo-list-tables` | List Cargo tables defined on the wiki. |
| `cargo-describe-table` | List a Cargo table's fields with their types and list-flags. |
| `cargo-query` | Run a Cargo SQL-style query. |

**[Wikibase](https://www.mediawiki.org/wiki/Extension:Wikibase_Repository)**

| Name | Description |
|---|---|
| `wikibase-search-entities` | Find items and properties by label or alias (prefix, or substring via `mode=contains`). |
| `wikibase-get-entity` | Read one entity's terms and statements, with referenced IDs resolved to labels; `statementIds=true` appends each claim GUID for an exact removal. |
| `wikibase-query` | Run a SPARQL query against the wiki's query service. Offered only for a repository whose siteinfo publishes one. |
| `wikibase-edit-entity` | Create or change an entity from Wikibase entity JSON. A lost response is verified against the wiki before you retry. Requires the `edit` right. |
| `wikibase-add-statement` | Add one statement with an item, string, external-id or url value. A lost response is verified against the wiki before you retry. Requires the `edit` right. |
| `wikibase-remove-statement` | Remove statements by exact ID, or by property plus value (`all=true` for a whole property). A lost response is verified against the wiki before you retry. Requires the `edit` right. |
| `wikibase-setsitelink` | Link a wiki page to an item (page ↔ item sitelink). A lost response is verified against the wiki before you retry. Requires the `edit` right. |

**LibreScienceTools extension packs (formerly EmbeddableContent)**

The Add\* forms of the [LibreScienceTools](https://librescience.org) (formerly EmbeddableContent) extension expose typed entity creation (quotations, math, code snippets, citable works, semantic entities, curated datasets). These tools mirror those forms field-for-field and are registered only on wikis where the extension is installed; they are split into domain packs (`content`, `source`, `entity`, `dataset`) so a tool name names its job. The vocabulary (which property or class item each field maps to) is resolved from the wiki at runtime — the tools are not tied to any particular instance's numbering. The tools' input schemas are built at runtime from the wiki's canonical field contract (`action=libresciencetools-contract`, JSON Schema draft 2020-12): a field or kind added on the wiki appears without an MCP release, and the contract is cached on disk as last-known-good (`MCP_CONTRACT_CACHE_DIR`, default `/app/data/field-contracts` / XDG state) so a wiki outage does not lose the schema. There is no pinned contract snapshot: tests use a small synthetic fixture (`tests/fixtures/field-contract.ts`) and `npm run check:live-contract` validates the live wiki's contract against the meta-schema. The curated-dataset contract is fetched the same way from `action=libresciencetools-dataset-contract` (cached under `<MCP_CONTRACT_CACHE_DIR>/dataset-contracts/`), and `npm run check:live-dataset-contract` validates the live document.

**`content` pack — quotations, math, code snippets and embed rendering**

| Name | Description |
|---|---|
| `content-add` | Create or update a quotation, math or code-snippet item through the wiki's own service (`action=addspecialcontent`), including the quotation `translations` and the math notes (`preNote` renders above the expression, `note` below). A create the duplication guard flags returns the existing item it collides with (`confirmDuplicate` forces the create); a lost response is verified by label. Requires the `edit` right. |
| `content-get-embed` | Render a LibreScienceTools item through the embed API (the Special:Embed renderer). |
| `content-lint` | Content lint (theme-fragile inline styles, `!important`, unbalanced math) for a page, revision or wikitext draft (`action=wbcontentlint`). |

**`source` pack — citable works and authority lookup**

| Name | Description |
|---|---|
| `source-add` | Create or update a citable work item through the wiki's own AddSource service (`action=addsource`), incl. the classic `Source:` page + sitelink. The class enum and fields are contract-driven — the full class set (the Zotero/CSL-aligned legal/document classes included) and their fields. A create the duplication guard flags returns the existing item it collides with (`confirmDuplicate` forces the create); a lost response is verified by label. Every outcome carries the wiki's `links` block — `mention` (`[[Source:<page title>|name-author]]`, the author-year marker required for a source named in prose), `cite` (`<ref>{{#cite:Q…}}</ref>`), `pageUrl`, `itemUrl` and `authorYear` when resolvable. Requires the `edit` right. |
| `source-authority-search` | Read-only search of the wiki's AddSource/AddPerson authority cascade (Wikidata, OpenAlex, Crossref, Open Library, ORCID, dblp, YouTube) for works, people, collectives and software. `resolveLocal` adds publisher/journal/author candidates; `suggestedAddFields` feeds the add tools. Never writes. |
| `source-resolve-authors` | Batch local author-name resolution for the AddSource author panel: returns parsed names and every local Person candidate for an explicit per-name decision. |

**`entity` pack — semantic entities and field discovery**

| Name | Description |
|---|---|
| `entity-add` | Create or update a person, agent, software, collective, fictional-character or other-class item through the wiki's own service (`action=addsemanticentity`), incl. the classic `Person:`/`Agent:`/`Collective:`/`FOSS:` page + sitelink and the `alias` field. A create the duplication guard flags returns the existing item it collides with (`confirmDuplicate` forces the create); a lost response is verified by label. Requires the `edit` right. |
| `entity-describe-type` | Return the field tables and resolved property IDs behind the add tools, plus the image-facts vocabulary and preseeded license label => Q-id map (served by the wiki's `action=*-fields` endpoints). |

**`dataset` pack — curated scientific datasets**

| Name | Description |
|---|---|
| `dataset-upsert` | Validate (`mode='validate'`) or apply (`mode='apply'`) a curated dataset manifest through the wiki's `action=datasetupsert`. The manifest is the shared contract (`dataset-manifest.schema.json`); a `pdf-figures-mcp` extractor envelope can be passed unchanged. Apply queues the `datasetApply` job and returns a `run_id`. Requires the `edit` right, plus `createpage`/`editentity` for the page and items. |
| `dataset-status` | Read a queued `datasetApply` run by `run_id` (`action=datasetstatus`): status, page revision, item IDs, row counts, warnings, validation report. |
| `dataset-query` | Read rows from the curated dataset store (`action=datasetquery`), filtered by `dataset_id`, `table_id`, `panel_key`, `column_key` and a full-text term, with pagination and `json`/`csv` output. The wiki enforces the access tier. |
| `dataset-contract` | Report the curated-dataset contract the server validates against for the targeted wiki: `manifest_version`, `hash`, `source` (`live` or `stale` last-known-good cache) and `fetched_at`. |

**`llm-context` pack — self-service LLM context**

| Name | Description |
|---|---|
| `llm-context-get` | Returns the LLM context of a wiki page or a Source item through the wiki's `action=llmcontext`: expanded page wikitext (templates, parser functions, nested `<ref>` citations, Source citation, File: media link) or a Source item's canonical text (APA citation, page/section outline and ranges, optional media manifest), under the session account's read rights. |

**[Animations](https://www.mediawiki.org/wiki/Extension:Animations) (with LibreScienceTools)**

The animation page is content (a complete HTML document in the `Animation:` namespace, served into a sandboxed iframe); the semantic item and its authorship facts live in LibreScienceTools. These tools create/update both in one call through the wiki's `action=addanimation` module, so the page, the sitelinked item (label `<leaf> (Animation)`, `instance of animation`) and the facts cannot drift. Gated on the LibreScienceTools extension.

| Name | Description |
|---|---|
| `animation-create` | Create an Animation: page and its semantic item. `page` + `content` are required (a complete HTML document, or an SVG wrapped into the minimal HTML shell); the optional facts are `attributedTo`, `author` (free text), `source`, `sourceUrl`, `year`, `license`, `licenseInfo` and `topic`. Returns `missingAuthorship` when the item still lacks an author or a licence (the page then shows a Fix banner). Requires the `edit` right. |
| `animation-update` | Update an existing Animation: page's content (optional) and/or facts; provided facts replace their statements and `clear` removes a fact field (never both). Creates the item first when the page has none. Requires the `edit` right. |

**[GeoGebra](https://www.mediawiki.org/wiki/Extension:GeoGebra) (with LibreScienceTools)**

The GeoGebra page holds raw commands (content model `text`); the semantic item and its authorship facts live in LibreScienceTools. These tools create/update both in one call through the wiki's generic `action=addmediainfo` module (`type=geogebra`), so the page, the sitelinked item (label `<leaf> (GeoGebra)`, `instance of GeoGebra worksheet`) and the facts cannot drift. Gated on the LibreScienceTools and GeoGebra extensions.

| Name | Description |
|---|---|
| `geogebra-create` | Create a GeoGebra: page and its semantic item. `page` + `content` are required; `content` is the raw command block (one complete command per line). The optional facts are `attributedTo`, `author` (free text), `source`, `sourceUrl`, `year`, `license`, `licenseInfo` and `topic`. Returns `missingAuthorship` when the item still lacks an author or a licence (the page then shows a Fix banner). Requires the `edit` right. |
| `geogebra-update` | Update an existing GeoGebra: page's commands (optional) and/or facts; provided facts replace their statements and `clear` removes a fact field (never both). Creates the item first when the page has none. Requires the `edit` right. |

**[WikibaseCitation](https://www.mediawiki.org/wiki/Extension:WikibaseCitation) (custom extension)**

| Name | Description |
|---|---|
| `citation-get-citation` | Format a citation for an item (json, apa, vancouver, bibtex, ris) through the wiki's citation API. |

### Resources

**`mcp://wikis/{wikiKey}`** — per-wiki resource exposing `sitename`, `server` (the wiki's public address), `articlepath`, `scriptpath`, and the `private` and `readOnly` flags.

- Those fields are the whole of it: the resource publishes a fixed list, so credentials and server-side settings in your configuration file are never exposed in resource content.
- After `add-wiki` or `remove-wiki`, the server sends `notifications/resources/list_changed` so clients refresh.

<details><summary>Example read result</summary>

```json
{
  "contents": [
    {
      "uri": "mcp://wikis/en.wikipedia.org",
      "mimeType": "application/json",
      "text": "{ \"sitename\":\"Wikipedia\",\"server\":\"https://en.wikipedia.org\",\"articlepath\":\"/wiki\",\"scriptpath\":\"/w\",\"private\":false }"
    }
  ]
}
```
</details>

### Environment variables

The variables below are relevant to any setup. Variables that only apply when self-hosting the HTTP transport (ports, timeouts, Host/Origin and SSRF guards) or running the hosted OAuth proxy are in [docs/deployment.md — environment variables](docs/deployment.md#environment-variables). Config-file substitution and upload-directory variables are in [docs/configuration.md](docs/configuration.md).

| Name | Description | Default |
|---|---|---|
| `CONFIG` | Path to your configuration file | `config.json` |
| `MCP_TRANSPORT` | Type of MCP server transport (`stdio` or `http`) | `stdio` |
| `MCP_LOG_LEVEL` | Minimum severity for logger output. One of `debug`, `info`, `notice`, `warning`, `error`, `critical`, `alert`, `emergency`, or `silent`. | `debug` |
| `MCP_CONTENT_MAX_BYTES` | Byte cap for the content bodies and result blocks tools return (wikitext, rendered HTML, diffs, statement and row listings), applied once per response. Tune to the target LLM client's tool-response budget. | `75000` |
| `MCP_HUMAN_FORM` | Server-wide default for the per-call `humanForm` argument: when `true`, section outlines come back as the legacy human-readable outline lines (`1 (History) — 2.1 KB`) instead of structured section objects. A per-call `humanForm` overrides it. | `false` |
| `MCP_FILE_DATA_MAX_BYTES` | Hard cap on the base64-encoded size of a `get-file-content` image response. A transport/safety backstop; tune the actual size per call with the tool's `width`. Over-cap calls error rather than truncate. | `1000000` |
| `MCP_MEDIA_MAX_BYTES` | Size cap on a `fetch-media` download (hard ceiling 100 MB). An over-cap download is refused with the cap in the message. Per-call `max_bytes` overrides it. | `20971520` |
| `MCP_UPLOAD_MAX_BYTES` | Memory cap on the server-side fetch used by `upload-file-from-url` / `update-file-from-url`. Files larger than this are handed to the wiki's own copy-upload instead of being buffered by the server. Guards this server's memory, not the wiki's `$wgMaxUploadSize`. | `104857600` |
| `MCP_USER_AGENT` | Replaces the `User-Agent` header of every outbound request, so wiki operators can reach you. Give a name and an email or URL, e.g. `ExampleBot/1.0 (bot@example.org)`. | `mediawiki-mcp-server/<version> (https://github.com/ProfessionalWiki/MediaWiki-MCP-Server)` |
| `MCP_CONTRACT_CACHE_DIR` | Directory where the LibreScienceTools (formerly EmbeddableContent) field contract's last-known-good copy is cached per wiki (`<wikiKey>.json`). Defaults to `field-contracts` under the `MCP_OAUTH_PROXY_STORE_FILE` directory (in Docker: `/app/data/field-contracts`), else the XDG state dir. Startup fails when the directory is not writable. | `unset` |
| `MCP_OAUTH_CREDENTIALS_FILE` | Override the default credentials store path. Default: `~/.config/mediawiki-mcp/credentials.json` (Linux/macOS) or `%APPDATA%\mediawiki-mcp\credentials.json` (Windows). | `unset` |
| `MCP_OAUTH_NO_BROWSER` | Set to `1` to skip launching a browser during the OAuth flow; the auth URL is logged to stderr instead. Useful in headless environments. | `unset` |

## Configuration

> [!NOTE]
> Config is only required when interacting with a private wiki or using authenticated tools.

Create a `config.json` file to configure wiki connections. Use the `config.example.json` as a starting point.

```json
{
  "defaultWiki": "en.wikipedia.org",
  "wikis": {
    "en.wikipedia.org": {
      "sitename": "Wikipedia",
      "server": "https://en.wikipedia.org",
      "articlepath": "/wiki",
      "scriptpath": "/w"
    }
  }
}
```

**Internal vs public address.** The `server` you configure may be an internal hostname (e.g. `http://mediawiki` in Docker); URLs handed back to the caller are built from the wiki's public address, so internal hostnames don't leak into links, once the internal host is listed in `MCP_TRUSTED_HOSTS`. See [docs/configuration.md — per-wiki fields](docs/configuration.md#per-wiki-fields).

For the full field reference, env-var substitution, secret sources, change tags, upload directories, and authentication options, see [docs/configuration.md](docs/configuration.md).

## Authentication

Tools marked 🔐 require authentication. Write tools (including extension-pack writes) are refused on a wiki that has `readOnly: true`, and hidden from `tools/list` when every configured wiki has it — see [Deployment](#deployment).

- **Browser-based OAuth (recommended).** Sign in through a browser tab the first time a tool needs auth. Set `oauth2ClientId` and `oauth2CallbackPort` per wiki — see [docs/configuration.md — OAuth (browser-based)](docs/configuration.md#oauth-browser-based).
- **Per-request bearer token (HTTP), deprecated.** Each request carries `Authorization: Bearer <token>` and the server forwards it to MediaWiki. Off by default, because an MCP server must not accept tokens that were not issued for it. See [docs/deployment.md — per-request bearer token](docs/deployment.md#per-request-bearer-token-http-transport-deprecated).
- **Hosted OAuth proxy (HTTP).** The server fronts one MediaWiki consumer as an OAuth 2.1 Authorization Server, so an OAuth-aware client signs each user in — no manual tokens. Point it at `https://<wiki>/mcp`; anonymous read still works. See [docs/deployment.md — hosted OAuth sign-in](docs/deployment.md#hosted-oauth-sign-in).
- **Manual OAuth2 access token.** Paste a long-lived token into `config.json`. See [docs/configuration.md — manual OAuth2 access token](docs/configuration.md#manual-oauth2-access-token).
- **Bot password.** Fallback when Extension:OAuth isn't installed. See [docs/configuration.md — bot password](docs/configuration.md#bot-password).

`cargo-query` needs the **`Create, query and delete data through the Cargo extension`** grant on a bot password or OAuth consumer, even on a wiki that lets every user run Cargo queries. The Cargo extension is also detected on wiki.gg wikis, which run `LIBRARIAN`, wiki.gg's fork of Cargo.

`dataset-upsert` needs the `edit` right plus the rights its apply path uses (`createpage` for the `Dataset:` pages, `editentity` for the dataset/table items); `dataset-query`, `dataset-status` and `dataset-contract` are read-only. The dataset contract is fetched live from the wiki (`action=libresciencetools-dataset-contract`; manifest / envelope / validation-report schemas and store field map) with the same last-known-good cache as the field contract (`<MCP_CONTRACT_CACHE_DIR>/dataset-contracts/`); `dataset-upsert` pre-checks the manifest against the live schema. There is no pinned dataset contract snapshot: tests use a fixture under `tests/fixtures/dataset-contract/`, and `npm run check:live-dataset-contract` validates the live document weekly. The extractor output (`pdf-figures-mcp extract_pdf_table` / `build_dataset_manifest`) is the same envelope, so no shape adapter is needed.

## Installation

Pick your client below, or use the [standard configuration](#standard-configuration) if it is not listed. `CONFIG` is optional; without it the server targets English Wikipedia. To point it at your own wiki and set up authentication for writes, see [docs/configuration.md](docs/configuration.md).

### Claude Code

Add this repository as a plugin marketplace, then install the bundled server:

```
/plugin marketplace add ProfessionalWiki/MediaWiki-MCP-Server
/plugin install mediawiki-mcp-server@professional-wiki
```

The plugin takes an optional configuration file, which points the server at your own wiki. Set it from the prompt when enabling the plugin, or at any time with `/plugin configure mediawiki-mcp-server@professional-wiki`. A command-line install takes the same value via `claude plugin install mediawiki-mcp-server@professional-wiki --config configPath=path/to/config.json`.

When installed as a plugin, the tools are namespaced `mcp__plugin_mediawiki-mcp-server_mediawiki__<tool>`; update any tool allowlists or hooks accordingly.

To configure the server directly instead, see the [Claude Code MCP docs](https://docs.anthropic.com/en/docs/claude-code/mcp). The short version:

```bash
claude mcp add mediawiki-mcp-server -- npx -y @professional-wiki/mediawiki-mcp-server@latest
# Environment variables go before the `--`:
claude mcp add mediawiki-mcp-server -e CONFIG=path/to/config.json -- npx -y @professional-wiki/mediawiki-mcp-server@latest
```

### Codex

Add this repository as a plugin marketplace, then install the bundled server:

```bash
codex plugin marketplace add ProfessionalWiki/MediaWiki-MCP-Server
codex plugin add mediawiki-mcp-server@professional-wiki
```

To point the plugin at your own wiki, set `CONFIG` in the shell you launch Codex from, for example `export CONFIG=path/to/config.json`. Codex has no per-plugin configuration; if you would rather not set an environment variable, `codex mcp add mediawiki --env CONFIG=path/to/config.json -- npx -y @professional-wiki/mediawiki-mcp-server@latest` registers the server directly and takes precedence over the plugin's copy.

See the [Codex plugins documentation](https://developers.openai.com/codex/plugins) for how to list, update, or remove plugins.

### Claude Desktop

Download [MediaWiki-MCP-Server.mcpb](https://github.com/ProfessionalWiki/MediaWiki-MCP-Server/releases/latest/download/MediaWiki-MCP-Server.mcpb) and double-click it to install the extension, which prompts for a configuration file path so you can point it at your own wiki instead of English Wikipedia.

### VS Code and Cursor

[![Install in VS Code](https://img.shields.io/badge/Add%20to-VS%20Code-blue?style=for-the-badge&labelColor=%230e1116&color=%234076b5)](https://insiders.vscode.dev/redirect/mcp/install?name=mediawiki-mcp-server&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40professional-wiki%2Fmediawiki-mcp-server%40latest%22%5D%7D)
[![Install in VS Code Insiders](https://img.shields.io/badge/Add%20to-VS%20Code%20Insiders-blue?style=for-the-badge&labelColor=%230e1116&color=%234f967e)](https://insiders.vscode.dev/redirect/mcp/install?name=mediawiki-mcp-server&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40professional-wiki%2Fmediawiki-mcp-server%40latest%22%5D%7D&quality=insiders)
[![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=mediawiki-mcp-server&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBwcm9mZXNzaW9uYWwtd2lraS9tZWRpYXdpa2ktbWNwLXNlcnZlckBsYXRlc3QiXX0%3D)

Or add the [standard configuration](#standard-configuration) by hand.

### Antigravity

Add the [standard configuration](#standard-configuration) to Antigravity's MCP config, either globally in `~/.gemini/config/mcp_config.json` or per-workspace in `.agents/mcp_config.json`.

If you previously installed the Gemini CLI extension, Antigravity's setup wizard offers to import your existing Gemini CLI configuration.

### OpenCode

OpenCode uses its own configuration shape rather than `mcpServers`; add this to `opencode.json` in your project root, or `~/.config/opencode/opencode.json` for a global install.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "mediawiki-mcp-server": {
      "type": "local",
      "command": ["npx", "-y", "@professional-wiki/mediawiki-mcp-server@latest"],
      "environment": {
        "CONFIG": "path/to/config.json"
      }
    }
  }
}
```

### Standard configuration

Most clients read the same server block. Paste it into the file listed for your client, replacing `mcpServers` with that client's root key:

| Client | Configuration file | Root key |
| --- | --- | --- |
| Cursor | `~/.cursor/mcp.json`, or `.cursor/mcp.json` per project | `mcpServers` |
| VS Code | `.vscode/mcp.json` per workspace, or the **MCP: Open User Configuration** command | `servers` |
| Devin Desktop (formerly Windsurf) | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` |
| Zed | `~/.config/zed/settings.json` | `context_servers` |
| LM Studio | `~/.lmstudio/mcp.json` | `mcpServers` |

```json
{
  "mcpServers": {
    "mediawiki-mcp-server": {
      "command": "npx",
      "args": ["-y", "@professional-wiki/mediawiki-mcp-server@latest"],
      "env": {
        "CONFIG": "path/to/config.json"
      }
    }
  }
}
```

For any other client, `npx add-mcp @professional-wiki/mediawiki-mcp-server` may work: [add-mcp](https://github.com/neon-solutions/add-mcp) is a community CLI that writes your client's configuration file for you. It sets the launch command only; add `CONFIG` yourself to point at your own wiki.

## Deployment

Running the server as a remote HTTP endpoint for other users has its own configuration requirements — see [docs/deployment.md](docs/deployment.md). A pre-built image is published at `ghcr.io/professionalwiki/mediawiki-mcp-server`. For day-2 operations (logs, `/health`/`/ready`, metrics, graceful shutdown), see [docs/operations.md](docs/operations.md).

## Security

Defaults are safe for single-user use. Before exposing the HTTP transport to others, lock down three things:

- **Terminate TLS at your reverse proxy.** Don't expose the MCP port directly on an untrusted network. See [docs/deployment.md — security checklist](docs/deployment.md#security-checklist).
- **Pair `MCP_BIND` with `MCP_ALLOWED_HOSTS` and `MCP_ALLOWED_ORIGINS`.** The HTTP transport binds to `127.0.0.1` by default. When you open it up with `MCP_BIND=0.0.0.0`, set `MCP_ALLOWED_HOSTS` to the hostnames your proxy forwards and `MCP_ALLOWED_ORIGINS` to the browser origins allowed to call the server — these block DNS-rebinding and cross-origin attacks respectively.
- **Uploads are opt-in.** `upload-file` is disabled until you list allowed directories in `uploadDirs` or `MCP_UPLOAD_DIRS`, and `fetch-media` writes until you list a directory in `mediaDirs` or `MCP_MEDIA_DIRS`. See [docs/configuration.md — upload directories](docs/configuration.md#upload-directories) and [— media directories](docs/configuration.md#media-directories).
- **Internal destinations need `MCP_TRUSTED_HOSTS`.** Outbound fetches are SSRF-guarded: a destination resolving to a private or loopback address (e.g. a Docker-network alias like `mediawiki.svc`) is refused until you list its host in `MCP_TRUSTED_HOSTS`. See [docs/deployment.md — outbound SSRF guard](docs/deployment.md#outbound-ssrf-guard).

Report a vulnerability via GitHub's [security advisory form](https://github.com/ProfessionalWiki/MediaWiki-MCP-Server/security/advisories/new) — full policy in [SECURITY.md](SECURITY.md).

## Contributing

Contributions are welcome — pull requests and issues (bugs, feature requests, suggestions) both work.

- **Working on tool code?** Start from [AGENTS.md](AGENTS.md) for repo layout, commands, and testing patterns.
- **Adding or modifying a tool?** Read [docs/tool-conventions.md](docs/tool-conventions.md) — it covers description voice, parameter docs, annotation hints, and MediaWiki terminology conventions.
- **Running a release?** See [docs/releasing.md](docs/releasing.md).

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
