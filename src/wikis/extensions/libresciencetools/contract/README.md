# LibreScienceTools (formerly EmbeddableContent) field contract

`field-contract.json` is emitted by the **ronzz-wikibase** repo — the
EmbeddableContent extension's `maintenance/emitFieldContract.php`, a pure
projection of the Flow field maps (the single authoring source for the Add*
flows). It is a JSON Schema draft 2020-12 document (version 3): per flow the
`$defs` hold one schema per field, each kind/class carries its `properties`
and JSON Schema `create` rules, plus optional `hooks` (client-side behaviour
ids) and `clearableFields`.

## How the MCP consumes it

The running server does NOT read this file. It fetches the contract live from
the wiki at `action=libresciencetools-contract` (legacy fallback `action=embeddable-contract`), compiles the JSON Schema with Ajv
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

## No pinned contract snapshot

There is no pinned copy of the wiki's field contract in this repo. The
running server fetches the live contract from `action=libresciencetools-contract` (legacy fallback `action=embeddable-contract`)
(disk-cached last-known-good), so a field added on the wiki needs no client
release and no fixture refresh.

- `field-contract.schema.json` is the published meta-schema of the contract
  document (kept here for validation).
- `tests/fixtures/field-contract.ts` is a small hand-written test contract
  exercising the compiler's features (flows, `$ref` fields, create rules,
  hooks, clearable fields, quarantine); it is not a copy of the wiki's field
  lists.
- `tests/tools/extensions/embeddable-content/field-contract.test.ts`
  validates that fixture against the meta-schema and compiles every field and
  create rule in Ajv 2020 strict mode.
- `scripts/check-live-contract.mjs` (`npm run check:live-contract`) fetches
  the **live** contract, validates it against the meta-schema and compiles
  every field/create rule; the scheduled `Live field contract` workflow runs
  it weekly against librescience.org.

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
   src/wikis/extensions/libresciencetools/contract/
cp <ronzz-wikibase>/extensions/EmbeddableContent/contract/validation-report.schema.json \
   src/wikis/extensions/libresciencetools/contract/
npm run gen:dataset-contract
```

`scripts/gen-dataset-contract.cjs` projects the contract to
`generated/datasetContract.ts`; `preflight` re-runs it and CI fails on
`git diff --exit-code`. The dataset contract is not formatted (`.prettierignore`)
so a refresh stays byte-identical.
