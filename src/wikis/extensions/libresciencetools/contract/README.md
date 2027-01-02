# LibreScienceTools (formerly EmbeddableContent) field contract

`field-contract.json` is emitted by the **ronzz-wikibase** repo — the
LibreScienceTools extension's `maintenance/emitFieldContract.php`, a pure
projection of the Flow field maps (the single authoring source for the Add*
flows). It is a JSON Schema draft 2020-12 document (version 3): per flow the
`$defs` hold one schema per field, each kind/class carries its `properties`
and JSON Schema `create` rules, plus optional `hooks` (client-side behaviour
ids) and `clearableFields`.

## How the MCP consumes it

The running server does NOT read this file. It fetches the contract live from
the wiki at `action=libresciencetools-contract`, compiles the JSON Schema with Ajv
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
running server fetches the live contract from `action=libresciencetools-contract`
(disk-cached last-known-good), so a field added on the wiki needs no client
release and no fixture refresh.

- `field-contract.schema.json` is the published meta-schema of the contract
  document (kept here for validation).
- `tests/fixtures/field-contract.ts` is a small hand-written test contract
  exercising the compiler's features (flows, `$ref` fields, create rules,
  hooks, clearable fields, quarantine); it is not a copy of the wiki's field
  lists.
- `tests/wikis/extensions/libresciencetools/field-contract.test.ts`
  validates that fixture against the meta-schema and compiles every field and
  create rule in Ajv 2020 strict mode.
- `scripts/check-live-contract.mjs` (`npm run check:live-contract`) fetches
  the **live** contract, validates it against the meta-schema and compiles
  every field/create rule; the scheduled `Live field contract` workflow runs
  it weekly against librescience.org.

## Dataset manifest contract (live)

There is no pinned copy of the dataset contract either. The running server
fetches it from `action=libresciencetools-dataset-contract` (the same
`{version, hash, contract}` payload shape as the field contract) and caches
the last-known-good under `<MCP_CONTRACT_CACHE_DIR>/dataset-contracts/`
(`datasetContract.ts` on top of the shared `liveContractStore.ts`). The
contract document carries `manifest_schema`, `envelope_schema`,
`validation_report_schema` and `store_fields` (`requiredFor`, `itemScoped`,
wiki-generated fields), emitted by the ronzz-wikibase LibreScienceTools
extension (`maintenance/emitDatasetContract.php`).

- `tests/fixtures/dataset-contract/` is the test-only golden fixture (the
  manifest/envelope/validation-report schemas, store field map, example
  manifest and the `dataset-conformance.json` conformance corpus);
  `dataset-contract.test.ts` validates it, runs every conformance case through
  Ajv and the client apply pre-check, and exercises the live loader.
- `scripts/check-live-dataset-contract.mjs` (`npm run check:live-dataset-contract`)
  compiles the live manifest/envelope/report schemas with Ajv 2020, checks the
  store-field map, runs the pinned conformance corpus against the **live**
  manifest schema, and compares every pinned fixture with the upstream file in
  `ronzz-wikibase` (raw GitHub `main`; `WIKIBASE_RAW_BASE` overrides, `SKIP_UPSTREAM=1`
  skips); the weekly `Live contracts` workflow runs it next to
  `check:live-contract`. A fixture drift or a live outcome that disagrees with
  the corpus fails the check.

The test fixture is refreshed only when a test needs the new shape: copy the
emitted files and the corpus from
`<ronzz-wikibase>/extensions/LibreScienceTools/contract/` into
`tests/fixtures/dataset-contract/`.
