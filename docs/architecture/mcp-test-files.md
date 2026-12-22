# MCP test files

How `tat` runs declarative MCP tests (US-003). The transport layer underneath is described in
[mcp-client-adapter.md](mcp-client-adapter.md).

## File kinds

A test file is an **MCP test file** exactly when it has a root `mcp` key. Anything else is an HTTP
test file. The discriminator is the file, not the test: there are no mixed files, and an HTTP
file never changes meaning.

| | HTTP test file | MCP test file |
|---|---|---|
| Root | `env`, `setup`, `timeout`, `suites` | the same, plus `mcp: { transport?, url, headers? }` |
| Test `method` | `GET`, `POST`, ... | `tools/list`, `tools/call` |
| Request fields | `url`, `headers`, `body` | `params` (`cursor`, or `name` + `arguments`) |
| Extra | | `expectError` (call only) |
| `response` | `true`, `status`, `body`, `headers` | `true`, `body` |

Validation lives in `packages/tat-shared/src/testFileSchema.ts` (one Zod schema per kind, chosen by
`isMcpTatContent`) and is mirrored by `tat-cli/schema.json` (`if: { required: [mcp] }`). Both are
strict in the same places and both keep `x-` extension keys. `tat-cli/tests/schemaSync.test.ts`
checks property parity and runs both validators over the contract fixtures.

Zod runs refinements only after the base shape parses, so a test with an invalid `method` reports
that problem first and cross-mode key hints on the next run. This is accepted.

## Execution model

```
cli.ts  runSingleFile
  ├─ load + validate, env, setup, --env-cmd, filterSuites      (same for both kinds)
  ├─ executor = mcp ? createMcpExecutor(mcp) : (default HTTP)   (MCP code imported lazily)
  └─ run(suites, env, { executor, ... })                        runner.ts
        ├─ missing-variable check for --test
        ├─ executor.prepare(fileVars)     only if some test will actually run
        ├─ for each suite/test: skip, executor.execute(test, vars), captures, bail
        └─ finally executor.close()
```

`TestExecutor` (`tat-cli/src/execution.ts`) is the only seam. The run loop has no knowledge of
HTTP or MCP. `tat-cli/src/mcp/testExecutor.ts` is the MCP implementation and the only caller of
`McpClient` outside tests.

## Session rules

- **One session per file run.** `prepare` resolves `mcp.url` and `mcp.headers` once and creates the
  client; the first executed test connects. Directory runs create one executor per file.
- **Lazy.** No executable test (all skipped, or filters match nothing) means `prepare` is never
  called: no client, no connection. `tat validate` never builds an executor.
- **File-level variables only.** `prepare` receives `{ ...env, ...manualVariables }`, never
  captures. An undefined variable there is a `ConfigurationError` (exit 2). A captured value can
  therefore not swap credentials into an open session.
- **No reconnect.** The connect promise is memoised. If initialization fails, every later test
  fails with the same error and nothing is retried.
- **No retry.** Each test issues exactly one request. A timed-out or dropped call is reported as
  failed; the adapter never reissues it (it may have changed server state).
- **Always closed.** `run()` closes the executor in `finally`: after completion, failure, `--bail`,
  `NoTestsMatchedError`, or an unexpected exception.

## Results

- The assertion/capture context is `buildResultContext(result, {}, durationMs)`: `$body` is the
  raw MCP result, its fields are spread at the root, `$duration` is set. No `$status`, no
  `$headers`. Evaluation is `@nanotiny/json-expression`, unchanged.
- Pass/fail for `tools/call`:

  | `isError` | `expectError` | Outcome |
  |---|---|---|
  | true | unset/false | fail, `error` = fixed tool-error message; assertions still recorded |
  | true | true | assertions decide |
  | not true | true | fail, `error` = fixed expected-error message |
  | not true | unset/false | assertions decide |

- `McpAdapterError` (timeout, transport, protocol, HTTP, invalid response, ...) always fails the
  test with the adapter's fixed message and no assertions. Any other exception propagates.
- `TestResult` is unchanged. MCP tests never set `responseStatus`/`responseHeaders`;
  `responseBody` is the raw result and only when `response` asks for it. A result may now have
  both `error` and failed assertions; reporters and the extension print both.

## Exit codes

`1`: assertion failure, tool error, `expectError` mismatch, any `McpAdapterError` during connect or
an operation. `2`: schema errors, undefined `mcp` variables, an unusable `mcp.url` (adapter
`invalid_options`), missing variables for `--test`, no matching suites/tests.

## Security

- Error text is fixed wording only: never the URL, header names or values, session IDs or server
  text. Tool-returned text never enters an error message.
- Result bodies are opt-in. Captures are printed, as for HTTP tests.
- `--insecure` sets `NODE_TLS_REJECT_UNAUTHORIZED=0` for the run, which also covers the MCP
  connection. The HTTP runner's automatic localhost exemption does not apply to MCP.

## VS Code extension

No MCP engine. The extension validates with the shared schema, runs the CLI, and reads the same
`RunResult`. `promptVariables.ts` additionally asks for undefined `mcp.url`/`mcp.headers`
variables before a run of an MCP file (header values masked) and scans `params` for captured values.
Like the CLI, it asks for no connection variables when no selected test would run (suite or test
`skip`). Every value entered for an MCP file is marked `sensitive` and travels to the CLI through
stdin (`--variables-stdin`, one JSON object of strings), never through process arguments, which
other local processes can read. There is no fallback to `--variables` for an older CLI. The
missing-variable guard in `prepare` uses own-property semantics (`Object.hasOwn`), the same as
interpolation, so inherited names such as `constructor` count as undefined.

## Not in scope

stdio and legacy SSE transports, OAuth, resources, prompts, automatic pagination, mixed files.
