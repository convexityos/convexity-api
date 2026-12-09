# API changelog

Notable changes to the public `/api/v1` surface. The OpenAPI snapshot in this repo is refreshed alongside each entry, so the commit history of `openapi.json` is the machine-readable diff log.

## v1.1.0 (2026-12-09)

- **Spreadsheet Add-Ins (`sdk/sheets/`):** Added Excel Office.js custom-function batcher (`=CVX.METRIC`, `=CVX.KPI`, `=CVX.SCORE`, `=CVX.DEBT`, up to 200 cells per micro-batch) and Google Sheets Apps Script integration (`=CVX_METRIC`, `=CVX_KPI`, `=CVX_SCORE`, `=CVX_DEBT`).

## v1.0.0 (2026-12-09)

- **Offline `optera.provenance.v1` verifiers (Python & TypeScript):** Zero-dependency canonical JSON hashing and receipt verification (`verify-receipt` CLI, zero-payload remote Signet verification, cross-language golden vectors).
- **Zero-dependency Python & TypeScript SDKs:** Full coverage of all 22 OpenAPI paths (25 operations) with strict `DataEnvelope` freshness helpers (`data_as_of`, `sync_status`, fail-closed stale/failed guards) and safe GET-only retry policy.
- **Agent Freshness & Provenance Evals (`evals/`):** 8-case zero-dependency benchmark testing whether AI agents respect `data_as_of`, `data: null` honesty, stale/failed fail-closed boundaries, tampered provenance bundles, and unsealed receipts.
- **Agent Mandate (`am/1`) MCP pricing catalog & quickstart:** `mcp/mandate-pricing.json` and `examples/mandated-agent/` showing budget-capped MCP tool execution.
- **CI verification:** Added GitHub Actions CI covering OpenAPI/MCP JSON validation, Python SDK tests, TypeScript SDK tests, and the 8-case eval harness.

## 2026-07-11

- Initial public snapshot: 22 routes (quotes, price history, reference, related companies, events, screener, Convexity Score, webhooks, exports, limits).
- MCP server manifest and connection guide (12 tools, Streamable HTTP).
- Quickstart examples: curl, Python, TypeScript.
