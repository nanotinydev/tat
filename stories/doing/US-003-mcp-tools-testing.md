# US-003 — Deliver declarative MCP tools testing

- **Status:** Doing
- **Priority:** P0
- **Area:** CLI / Shared schema / VS Code compatibility
- **Dependencies:** US-002
- **Started:** 2026-12-22
- **Completed:** —

## User story

As an MCP server developer, I want to write TAT test files that discover and invoke tools with assertions and captures, so that I can regression-test server behavior predictably in local development and CI without an LLM.

## Scope

- Implement the file contract in the [epic](../epics/mcp-testing.md): root `mcp` configuration (Streamable HTTP URL, optional headers), MCP test methods `tools/list`, `tools/call`, typed params and explicit call-only `expectError`.
- Update both shared Zod schema and published JSON schema with mode-specific validation; reject cross-mode fields/operations and unknown/misspelled keys while preserving established extension-key behavior.
- Reuse the current runner, interpolation, assertions, captures, timeout precedence, filtering, skip/bail, directory reporting and --variables/setup/env support. Keep MCP operation execution separate in a small module.
- Use raw MCP result as `$body` and preserve existing assertion/capture conventions and `$duration`; do not invent HTTP status/headers for MCP results.
- Preserve shared RunResult JSON contract; support MCP results in console, JSON and JUnit. Response reporting is opt-in for MCP result bodies; reject meaningless HTTP status/header response selectors in MCP mode.
- Align VS Code parser, prompt variable discovery (including MCP URL, headers and params) and Test Explorer execution/report formatting. No separate extension MCP engine.

## Out of scope

Mixed HTTP/MCP in one file, stdio, legacy SSE transport, OAuth flow, resources, prompts, protocol fuzzing, automatic tool catalog crawling or execution, new assertion language, publishing.

## Acceptance criteria

- [ ] Existing HTTP fixtures continue to validate and run without migration. A directory run can execute HTTP and MCP files independently; failures still follow the existing directory error aggregation contract.
- [ ] CLI validate, published JSON schema and extension accept valid MCP JSON/YAML and reject invalid combinations, unsupported operations, missing URL/name, malformed params, misplaced HTTP-only fields and unknown transport. Validation does not contact the server.
- [ ] A real built CLI runs an MCP tools/list and tools/call fixture against the local MCP server. Pagination cursor can be captured and reused; arguments and headers support interpolation, including manual variables with existing precedence. Assertions and captures reuse the current engine, not a parallel evaluator.
- [ ] Per-file session initializes only once for selected executable tests and closes on normal completion, failure or bail. Files with no selected executable tests do not connect; skip/filter behavior and flags match HTTP behavior. Timeout precedence follows existing CLI/file/test rules, with a bounded MCP default.
- [ ] A tool result with isError true fails even without assertions. Call-only expectError true makes a tool error an expected result and still evaluates assertions; a normal result then fails. Protocol/transport/timeout errors always fail. Missing variables/configuration errors follow existing CLI classification; assert/tool/transport failures exit 1, configuration errors exit 2, passing tests exit 0.
- [ ] JSON output validates with RunResultSchema; console and JUnit include appropriate failure/passed/skipped status. JUnit XML is parseable. No fabricated HTTP status or headers; MCP response bodies are emitted only when requested.
- [ ] Environment/setup/header secrets are not echoed by default on success or error; parser diagnostics remain safe. Tool output is treated as data only; avoid actual secret-bearing capture/output fixtures except dummy markers with explicit tests.
- [ ] Extension Test Explorer builds and executes MCP tests using existing CLI; prompt discovery includes missing MCP URL/header/params variables without exposing stored secrets. Contract tests run real CLI output through extension parsing/formatting.
- [ ] npm run verify and npm run smoke:packaged-cli pass. Update schema, CLI docs, extension docs and applicable repo rules/changelog together.

## Implementation notes

Read [epic](../epics/mcp-testing.md), [AGENTS.md](../../AGENTS.md), and repo-local triage, contract guard and harness skills. Prefer a clearly discriminated execution model (HTTP versus MCP) over scattered conditions across the runner. Resolve the effective file-level configuration once after variable resolution, keeping per-test captures available to subsequent operation params. MCP session lifetime is file-scoped, not global; do not interpolate credential changes into a reused session or silently reconnect. Validate actual example expressions with the existing json-expression library. For schema synchronization test both modes and strictness, not only property names. Ensure the published schema URL remains owned/pinned as applicable.

## Tests and evidence

- [ ] Shared schema parity tests for valid/invalid HTTP and MCP cases
- [ ] Runner tests for skip/filter/bail, caps, error and timeout semantics
- [ ] End-to-end built CLI contract fixtures in JSON and YAML; directory mix, variable/capture flow, expected-error mode
- [ ] Extension parser/prompt discovery and output contract tests
- [ ] Security/privacy review, docs and changelog
- [ ] npm run verify and npm run smoke:packaged-cli
- **Evidence / commit / PR:** —

## Risks / blockers

MCP results may contain structured or unstructured content; preserve the real SDK result instead of coercing every result into a single guessed shape. Avoid retrying operations that may mutate server state. If an existing output contract needs a change, update shared schemas and extension together and document why.
