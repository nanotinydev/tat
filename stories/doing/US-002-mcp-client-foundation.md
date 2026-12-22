# US-002 — Establish the MCP client transport foundation

- **Status:** Doing
- **Priority:** P0
- **Area:** CLI / MCP / Security
- **Dependencies:** US-001
- **Started:** 2026-12-22
- **Completed:** —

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

- [ ] Adapter uses a pinned stable official SDK; an architecture note records package and Node/runtime trade-offs and reference links.
- [ ] Local Streamable HTTP test server proves real initialization, list and call operations with both JSON and SSE response modes; a stateful server verifies reuse of the negotiated session.
- [ ] Explicit headers are applied consistently to initialization and operation requests. Normal TLS validation remains enabled; credentials are not printed in errors, logs or reports.
- [ ] Timeout/cancellation abort connection/operations promptly, including a stalled response; resources/streams are closed on success and failure. Cleanup cannot indefinitely block completion; close/session termination is attempted when supported.
- [ ] Missing tools capability, invalid responses, unreachable/unauthorized endpoint, unsupported protocol and transport failure produce safe distinguishable errors. Raw SDK errors containing credentials or response snippets are not emitted.
- [ ] A failing/ambiguous mutation call is not automatically sent a second time; tests record invocation count.
- [ ] Existing HTTP runner, public test schema, extension contract and exit codes unchanged; npm run verify and packaged CLI smoke pass with the new dependency.

## Implementation notes

Read [epic](../epics/mcp-testing.md) and [AGENTS.md](../../AGENTS.md). Use a dedicated adapter module, not tool-specific test cases in http.ts or one monolithic file. Check tsup dependency handling and published package files so an SDK import is available after npm installation. Design against official SDK docs for the actual selected version; prefer injectable dependencies only where they improve deterministic tests. Avoid disabling TLS for the entire process. Fixture uses dummy credentials and a dynamic loopback port; no external network required at test runtime.

## Tests and evidence

- [ ] Adapter unit tests (options, error sanitization, deadline and close)
- [ ] Real local MCP integration tests (JSON/SSE, stateful session, auth, fault cases)
- [ ] npm run verify and npm run smoke:packaged-cli
- [ ] Security/privacy impact and cross-package impact documented
- **Evidence / commit / PR:** —

## Risks / blockers

SDK/protocol behavior varies by version and server; prove supported transport behavior rather than claiming universal MCP interoperability.
