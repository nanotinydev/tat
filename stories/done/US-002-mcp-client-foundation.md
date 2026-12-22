# US-002 — Establish the MCP client transport foundation

- **Status:** Done
- **Priority:** P0
- **Area:** CLI / MCP / Security
- **Dependencies:** US-001
- **Started:** 2026-12-22
- **Completed:** 2026-12-22

## User story

As a TAT developer, I want a reusable MCP client adapter, so that MCP tests can rely on a correctly initialized and managed protocol session without duplicating the runner.

## Scope

- Select a stable official TypeScript MCP SDK compatible with the Node baseline; record exact version, license and supported protocol versions in a short architecture note. Lock dependencies.
- Introduce an isolated client adapter for Streamable HTTP, accepting resolved endpoint, headers and timeout/cancellation; expose initialize/connect, list tools, call tool, and close operations.
- Use the SDK's lifecycle/transport support; verify negotiated capabilities and response shapes. Support JSON and SSE responses within Streamable HTTP, including a server that assigns a session ID.
- Define stable safe adapter error categories, cancellation and cleanup. Enforce a finite initialization and request deadline (default 30 seconds unless configured). Never automatically replay a failed tool invocation, even if the connection fails after sending it.
- Add a local deterministic MCP server fixture and unit/integration tests. Do not expose half-implemented user-facing schema/flags.

## Out of scope

Public MCP test file syntax/CLI integration (US-003); stdio, legacy HTTP+SSE, OAuth interactive client, server-side MCP hosting, resource/prompt methods, background protocol features, live Kinnuvo calls.

## Acceptance criteria

- [x] Adapter uses a pinned stable official SDK; an architecture note records package and Node/runtime trade-offs and reference links.
- [x] Local Streamable HTTP test server proves real initialization, list and call operations with both JSON and SSE response modes; a stateful server verifies reuse of the negotiated session.
- [x] Explicit headers are applied consistently to initialization and operation requests. Normal TLS validation remains enabled; credentials are not printed in errors, logs or reports.
- [x] Timeout/cancellation abort connection/operations promptly, including a stalled response; resources/streams are closed on success and failure. Cleanup cannot indefinitely block completion; close/session termination is attempted when supported.
- [x] Missing tools capability, invalid responses, unreachable/unauthorized endpoint, unsupported protocol and transport failure produce safe distinguishable errors. Raw SDK errors containing credentials or response snippets are not emitted.
- [x] A failing/ambiguous mutation call is not automatically sent a second time; tests record invocation count.
- [x] Existing HTTP runner, public test schema, extension contract and exit codes unchanged; npm run verify and packaged CLI smoke pass with the new dependency.

## Implementation notes

Read [epic](../epics/mcp-testing.md) and [AGENTS.md](../../AGENTS.md). Use a dedicated adapter module, not tool-specific test cases in http.ts or one monolithic file. Check tsup dependency handling and published package files so an SDK import is available after npm installation. Design against official SDK docs for the actual selected version; prefer injectable dependencies only where they improve deterministic tests. Avoid disabling TLS for the entire process. Fixture uses dummy credentials and a dynamic loopback port; no external network required at test runtime.

## Tests and evidence

- [x] Adapter unit tests (options, error sanitization, deadline and close)
- [x] Real local MCP integration tests (JSON/SSE, stateful session, auth, fault cases)
- [x] npm run verify and npm run smoke:packaged-cli
- [x] Security/privacy impact and cross-package impact documented
- **Evidence / commit / PR:** PR [#23](https://github.com/nanotinydev/tat/pull/23), implementation commit `d8e17a2`.
  - SDK: `@modelcontextprotocol/client` 2.6.0 (Apache-2.0), pinned exactly and locked in the root `package-lock.json`; `@modelcontextprotocol/server` 2.6.0 is a test-only devDependency. Architecture note: [docs/architecture/mcp-client-adapter.md](../../docs/architecture/mcp-client-adapter.md).
  - CI run [51000110991](https://github.com/nanotinydev/tat/actions/runs/51000110991) on `d8e17a2`: `npm ci` + `npm run verify` passed on Node 22, 24 and 26 on ubuntu-latest and windows-latest (6 jobs); `npm run smoke:packaged-cli` passed on the three ubuntu jobs. The Node 26 log shows `tests/mcp/client.unit.test.ts` (43 tests) and `tests/mcp/client.integration.test.ts` (32 tests) passing, 285 CLI tests in total, 56 extension/shared, 17 contract.
  - Local, Windows 11, each from a clean `npm ci`: Node 24.22.2 and Node 22.14.0. `npm run verify` and `npm run smoke:packaged-cli` passed on both with the same counts. `npx vitest run tests/mcp` (in `tat-cli/`) was run three more times in a row: 75 passed each time.
  - What the integration tests prove against a real local Streamable HTTP server (official server SDK, dynamic loopback port, dummy credentials): initialize, `tools/list` by page and `tools/call` in JSON and SSE response modes; reuse of the server-assigned session ID and negotiated protocol version, and session termination on close; configured headers on every request; deadline and cancellation aborting stalled initialization and stalled calls; a dropped connection after send reported as `transport` with a server-side invocation count of 1; distinct categories for 401/403, unreachable, other HTTP status, unsupported protocol, missing tools capability, malformed JSON, invalid result and JSON-RPC error; no credentials, URL, session ID or server text in any error or on the console; bounded, idempotent close.
  - Smoke script now imports every declared runtime dependency from the installed CLI's location (7 importable), which covers the SDK that tsup leaves external.
  - Security/privacy: adapter errors are built from fixed wording and numeric or enum-like details only; the SDK error is never attached as `cause`; the SDK logger is silenced; the session ID is not exposed; TLS settings are untouched and there is no insecure option; redirects stay same-origin (SDK default).
  - Cross-package impact: none. No file under `vscode-extension/`, `packages/tat-shared/` or `tests/contracts/` changed; public test schema, CLI flags, output and exit codes are unchanged; extension tests and the contract harness pass.
  - Gaps / limitations: a real certificate failure is not exercised end to end (tests check that no TLS setting is changed and that a certificate error code maps to `unreachable`). The adapter uses the `initialize` handshake only; the SDK's opt-in `2026-07-28` negotiation is off. The text of a server JSON-RPC error is dropped (code kept), a decision left to US-003. `tat-cli/package-lock.json`, a secondary lockfile `npm ci` does not use, was not regenerated. Interoperability is proven against the official server SDK only. No live or external MCP server was called.

## Risks / blockers

SDK/protocol behavior varies by version and server; prove supported transport behavior rather than claiming universal MCP interoperability.
