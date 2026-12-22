# US-003 — Deliver declarative MCP tools testing

- **Status:** Done
- **Priority:** P0
- **Area:** CLI / Shared schema / VS Code compatibility
- **Dependencies:** US-002
- **Started:** 2026-12-22
- **Completed:** 2026-12-22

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

- [x] Existing HTTP fixtures continue to validate and run without migration. A directory run can execute HTTP and MCP files independently; failures still follow the existing directory error aggregation contract.
- [x] CLI validate, published JSON schema and extension accept valid MCP JSON/YAML and reject invalid combinations, unsupported operations, missing URL/name, malformed params, misplaced HTTP-only fields and unknown transport. Validation does not contact the server.
- [x] A real built CLI runs an MCP tools/list and tools/call fixture against the local MCP server. Pagination cursor can be captured and reused; arguments and headers support interpolation, including manual variables with existing precedence. Assertions and captures reuse the current engine, not a parallel evaluator.
- [x] Per-file session initializes only once for selected executable tests and closes on normal completion, failure or bail. Files with no selected executable tests do not connect; skip/filter behavior and flags match HTTP behavior. Timeout precedence follows existing CLI/file/test rules, with a bounded MCP default.
- [x] A tool result with isError true fails even without assertions. Call-only expectError true makes a tool error an expected result and still evaluates assertions; a normal result then fails. Protocol/transport/timeout errors always fail. Missing variables/configuration errors follow existing CLI classification; assert/tool/transport failures exit 1, configuration errors exit 2, passing tests exit 0.
- [x] JSON output validates with RunResultSchema; console and JUnit include appropriate failure/passed/skipped status. JUnit XML is parseable. No fabricated HTTP status or headers; MCP response bodies are emitted only when requested.
- [x] Environment/setup/header secrets are not echoed by default on success or error; parser diagnostics remain safe. Tool output is treated as data only; avoid actual secret-bearing capture/output fixtures except dummy markers with explicit tests.
- [x] Extension Test Explorer builds and executes MCP tests using existing CLI; prompt discovery includes missing MCP URL/header/params variables without exposing stored secrets. Contract tests run real CLI output through extension parsing/formatting.
- [x] npm run verify and npm run smoke:packaged-cli pass. Update schema, CLI docs, extension docs and applicable repo rules/changelog together.

## Implementation notes

Read [epic](../epics/mcp-testing.md), [AGENTS.md](../../AGENTS.md), and repo-local triage, contract guard and harness skills. Prefer a clearly discriminated execution model (HTTP versus MCP) over scattered conditions across the runner. Resolve the effective file-level configuration once after variable resolution, keeping per-test captures available to subsequent operation params. MCP session lifetime is file-scoped, not global; do not interpolate credential changes into a reused session or silently reconnect. Validate actual example expressions with the existing json-expression library. For schema synchronization test both modes and strictness, not only property names. Ensure the published schema URL remains owned/pinned as applicable.

## Tests and evidence

- [x] Shared schema parity tests for valid/invalid HTTP and MCP cases
- [x] Runner tests for skip/filter/bail, caps, error and timeout semantics
- [x] End-to-end built CLI contract fixtures in JSON and YAML; directory mix, variable/capture flow, expected-error mode
- [x] Extension parser/prompt discovery and output contract tests
- [x] Security/privacy review, docs and changelog
- [x] npm run verify and npm run smoke:packaged-cli
- **Evidence / commit / PR:** commit `9c6f59a`, PR [nanotinydev/tat#24](https://github.com/nanotinydev/tat/pull/24)

### Evidence (2026-12-22)

**Commands and results**

| Command | Node | Result |
|---|---|---|
| `npm run verify` | 24.22.2 (local, Windows) | exit 0: lint clean; 358 CLI tests, 97 extension/shared tests, 48 contract tests passed |
| `npm run smoke:packaged-cli` | 24.22.2 | passed: `7 runtime dependencies importable, MCP test file runnable` |
| `npm run verify` | 22.14.0 (local, Windows) | exit 0 |
| `npm run smoke:packaged-cli` | 22.14.0 | passed, same message |
| CI run 51013143604 on `9c6f59a` | 22, 24, 26 on ubuntu-latest and windows-latest | all 6 `verify` jobs passed; `pokeapi-example` and `schema-urls` passed |

**Where each criterion is verified**

- HTTP unchanged, mixed directory, error aggregation: existing HTTP contract tests unchanged and passing; `tests/contracts/mcp.contract.test.ts` "directories that mix HTTP and MCP test files" (exit 2 with `errors[]` for the unusable file, exit 0 once configurable, in json/junit/console).
- Validation (CLI, JSON schema, extension): `packages/tat-shared/tests/testFileSchema.test.ts` (34 tests), `tat-cli/tests/schemaSync.test.ts` (43 tests: property parity for all 9 definitions, plus Zod and ajv agreeing on every fixture in `tests/contracts/fixtures/mcp`, `mcp-invalid`, `mixed`), contract test "rejects %s for validate, run and the extension alike" for all 11 invalid fixtures. "does not connect ..." asserts `tat validate` sends zero requests.
- Built CLI against the local MCP server: contract tests on `mcp-pass.tat.json` (JSON and SSE responses), `mcp-flow.tat.yml`, `mcp-fail.tat.yaml`: cursor captured and reused, argument and header interpolation, manual variable overriding env and capture. Assertions/captures go through `runAssertions`/`runCaptures` (`@nanotiny/json-expression`); no new evaluator.
- Session lifecycle: `expectSingleSession` in the contract tests (one `initialize`, one session ID on every request, session terminated) after success, failure, `--bail` and timeout; zero requests when all tests are skipped or filters match nothing. `tat-cli/tests/mcp/testExecutor.test.ts` (29 tests) covers lazy connect, `--test`, timeout precedence and the 30000 ms default.
- Error semantics and exit codes: executor tests for the `isError`/`expectError` matrix and every adapter error category; contract tests assert exit 1 for tool/assertion/protocol/unauthorized/unreachable/timeout and exit 2 for undefined `mcp` variables and missing `--test` variables. A stalled call is sent once (`toolCalls.stall == 1`).
- Output: every JSON run is parsed with the extension's `parseRunOutput` (`RunResultSchema`); JUnit output is validated and parsed with `fast-xml-parser`; `responseStatus`/`responseHeaders` asserted absent; `responseBody` only for tests with `response`.
- Secrets: contract tests assert the token, a wrong token, session IDs and the server-text marker never appear in stdout/stderr for success, failure, 401 and directory runs. Fixtures contain only dummy values supplied at run time.
- Extension: contract tests run real CLI output through `parseTestFile`, `findPromptVariables`, `formatFailureMessages`, `formatTestResultResponseLines`; `vscode-extension/tests/promptVariables.test.ts` covers MCP url/header/params discovery and prompt wording.
- Docs: `tat-cli/README.md` ("Testing MCP Servers"), `vscode-extension/README.md`, `CHANGELOG.md`, `AGENTS.md`, `Rules/project-tat-schema-compatibility.md`, `Rules/project-tat-cli-exit-codes.md`, `docs/architecture/mcp-test-files.md`. The README example expressions were checked against the expression library.

**Security / privacy review**

- Error text comes only from `McpAdapterError` fixed wording or two fixed executor messages; tool-returned text is never copied into an error.
- `mcp.url`/`mcp.headers` are resolved once from file-level variables; captures cannot change them.
- The extension masks typed `mcp.headers` values. Every value entered for an MCP file reaches the CLI through stdin (`--variables-stdin`), so it is in neither the process arguments nor the logged command line (review follow-up below).
- No real endpoints, tokens or household data in fixtures or docs. Not published; version not bumped.

**Gaps and decisions**

- `--insecure` with an HTTPS MCP server using a self-signed certificate is documented (it disables verification process-wide) but not covered by a test.
- Node 26 is verified in CI only (not installed locally).
- The extension pins the published JSON Schema at 1.0.5 for `.tat.json` IntelliSense, so the editor may underline `mcp` until a release publishes the new schema and the pin moves. Test Explorer and `tat: Validate File` are correct.
- Assertions cannot filter arrays (the expression library accepts `|` filters only in captures), so "tool X is listed" is done by capturing with a filter. Documented in the README; no new assertion language was added (out of scope).
- Zod skips refinements when the base shape is invalid, so an invalid `method` is reported before cross-mode key hints on the same test.
- A failed test can now carry both `error` and failed assertions. The JSON shape is unchanged; console, JUnit and the extension print both.
- New test-only devDependencies: `ajv` 8.20.0 and `fast-xml-parser` 5.12.1 (exact pins).
- No live Kinnuvo run is part of this story; that is an opt-in smoke test requiring owner approval.

**Review follow-up (PR 24 review, 2026-12-22)**

Three findings were raised in review and fixed on the same branch, each with regression tests:

- P2, credentials in process arguments: the CLI gained `--variables-stdin` (one JSON object of strings on stdin; input is never echoed; `--variables` unchanged and wins for a duplicate key). The extension sends every value entered for an MCP file through it and does not fall back to arguments for an older CLI. Tests: `tat-cli/tests/cli.test.ts` (parsing, merge, rejection without echo, TTY, size limit), `vscode-extension/tests/tatRunner.test.ts` (spawned argv and diagnostics contain no secret; stdin payload; old-CLI message), `tests/contracts/mcp.contract.test.ts` (built CLI run through stdin; malformed input exits 2 with no request).
- P2, inherited property names: the missing-variable guard uses `Object.hasOwn`. Tests in `tat-cli/tests/mcp/testExecutor.test.ts` cover `constructor`, `toString`, `hasOwnProperty`, `__proto__` (no session created) and a legitimately defined own property.
- P3, prompting when nothing runs: the extension asks for MCP connection variables only when a selected test is executable. `vscode-extension/tests/promptVariables.test.ts` covers all-skipped file, suite and individual-test selections.

Commands after the fixes: `npm run verify` exit 0 on Node 24.22.2 and on Node 22.14.0 (374 CLI, 102 extension/shared, 49 contract tests); `npm run smoke:packaged-cli` passed on Node 24.22.2.

Decision: values entered for HTTP test files still travel as `--variables` arguments, so the extension keeps working with CLIs that predate `--variables-stdin`. Stdin is consumed before `setup`/`--env-cmd` run, so those commands cannot read from it when the flag is used (documented).

## Risks / blockers

MCP results may contain structured or unstructured content; preserve the real SDK result instead of coercing every result into a single guessed shape. Avoid retrying operations that may mutate server state. If an existing output contract needs a change, update shared schemas and extension together and document why.
