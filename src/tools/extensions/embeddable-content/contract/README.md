# EmbeddableContent field contract

`field-contract.json` is emitted by the **ronzz-wikibase** repo — the
EmbeddableContent extension's `maintenance/emitFieldContract.php`, a pure
projection of the Flow field maps (the single authoring source for the Add*
flows). It is a JSON Schema draft 2020-12 document (version 3): per flow the
`$defs` hold one schema per field, each kind/class carries its `properties`
and JSON Schema `create` rules, plus optional `hooks` (client-side behaviour
ids) and `clearableFields`.

## How the MCP consumes it

The running server does NOT read this file. It fetches the contract live from
the wiki at `action=embeddable-contract`, compiles the JSON Schema with Ajv
2020 (`fieldContract.ts`), builds each add tool's input schema via
`fromJsonSchema`, and caches the last-known-good contract on disk
(`MCP_CONTRACT_CACHE_DIR`, defaulting to the directory of
`MCP_OAUTH_PROXY_STORE_FILE` + `/field-contracts`, or the XDG state dir):

- First run with no cache: a live fetch is required; while the fetch has not
  succeeded, add calls fail `upstream_failure` and the tool advertises only its
  static control arguments + `extraFields`.
- A wiki outage after a successful fetch: the last-known-good contract is
  served as `stale`.
- Unsupported field schema keywords are quarantined **per field** (the field
  is omitted from the typed schema, logged, and still reachable via
  `extraFields`); unsupported hook ids leave the field exposed and forwarded
  unchanged. Nothing is silently downgraded.
- Create-time rules are pre-checked client-side from the contract's `create`
  JSON Schema; `wikiOnly` rules stay wiki-enforced (e.g. quotation attribution
  inferred from inline `#cite` refs).
- `extraFields` is the permanent passthrough: a name → value map forwarded to
  the wiki, with contract hooks applied to known hooked fields.

## Fixture refresh

The pinned `field-contract.json` and `field-contract.schema.json` are test/CI
fixtures, copied from ronzz-wikibase:

```sh
cp <ronzz-wikibase>/extensions/EmbeddableContent/contract/field-contract.json \
   src/tools/extensions/embeddable-content/contract/field-contract.json
cp <ronzz-wikibase>/extensions/EmbeddableContent/contract/field-contract.schema.json \
   src/tools/extensions/embeddable-content/contract/field-contract.schema.json
```

`tests/tools/extensions/embeddable-content/field-contract.test.ts` validates
the fixture against the meta-schema and compiles every field/create schema in
Ajv 2020 strict mode. `scripts/check-live-contract.mjs` compares the fixture
against a live wiki's `action=embeddable-contract`.

## Dataset manifest contract (pinned)

The `dataset-*.json` and `validation-report.schema.json` files in this
directory are the **same pinned-copy rule** for the curated-dataset pipeline.
They are emitted by the ronzz-wikibase EmbeddableContent extension
(`maintenance/emitDatasetContract.php`) and copied verbatim:

- `dataset-manifest.schema.json` — the manifest (one dataset, N tables).
- `dataset-envelope.schema.json` — `{ manifest, validation_report, manifest_path }`,
  the shape `pdf-figures-mcp extract_pdf_table` returns and `embeddable-dataset-upsert`
  accepts.
- `validation-report.schema.json` — the report shared by the extractor and the
  wiki.
- `dataset-store-fields.json` — manifest path → SQL column, `requiredFor`
  (`validate` / `apply`) and the wiki-generated fields.
- `dataset-manifest.example.json` — the golden fixture, validated by
  `tests/tools/extensions/embeddable-content/dataset-contract.test.ts`.

Refresh after a wiki-side change:

```sh
cp <ronzz-wikibase>/extensions/EmbeddableContent/contract/dataset-*.json \
   src/tools/extensions/embeddable-content/contract/
cp <ronzz-wikibase>/extensions/EmbeddableContent/contract/validation-report.schema.json \
   src/tools/extensions/embeddable-content/contract/
npm run gen:dataset-contract
```

`scripts/gen-dataset-contract.cjs` projects the contract to
`generated/datasetContract.ts`; `preflight` re-runs it and CI fails on
`git diff --exit-code`. The dataset contract is not formatted (`.prettierignore`)
so a refresh stays byte-identical.
