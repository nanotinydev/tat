# Changelog

## Unreleased

- **Security:** the CLI and the VS Code extension now validate with Zod 4 (`^4.6.7`, was `^3.22.0`), which is outside the range affected by [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) (CVE-2023-54404). `npm audit` no longer reports it for the CLI
- The Zod fix only covers collections with a maximum size, and TAT sets none. So TAT now stops checking a list or map after about 100 problems and says so, instead of recording one problem per invalid entry. Files are never rejected for their size, and files with fewer problems still get the full list
- The test file format, `schema.json`, the JSON result, exit codes and the wording of validation errors are unchanged. A file with several mistakes can now list one or two that used to appear only after the others were fixed. A `__proto__` key with a non-string value in `env`, `headers` or `capture` is now ignored instead of rejected; it never took effect

## 2.0.0

- **New: MCP server testing.** A test file with a root `mcp` object (`url`, optional `headers`, Streamable HTTP transport) is an MCP test file. Its tests use `method: tools/list` (optional `params.cursor`, one page per test) or `method: tools/call` (`params.name`, optional `params.arguments`), with the same assertions, captures, `skip`, `timeout`, tags, `--suite`/`--test`, `--bail`, `--variables`, env and `setup` as HTTP tests. See "Testing MCP Servers" in the CLI README
- In MCP tests `$body` is the raw MCP result (its fields are also at the root) and `$duration` is available; there is no `$status` or `$headers`. `response: true` (or `{ body: true }`) includes the result in output; the `status`/`headers` selectors are rejected
- A tool result with `isError: true` fails the test even without assertions. `expectError: true` (call only) makes a tool error the expected outcome, still evaluates assertions, and fails on a normal result. Protocol, transport and timeout errors always fail. These exit with code 1; an undefined variable in `mcp.url`/`mcp.headers` or an unusable URL is a configuration error (exit code 2)
- One MCP session per file run: initialized once when the first test runs, reused, closed on completion, failure or `--bail`. Nothing connects when no test will run, or for `tat validate`. Operations are never retried and the session is never silently reopened. MCP operations default to a 30000 ms timeout when none is set
- Runnable MCP examples with a local server in `examples/mcp` (`npm run examples:mcp`), including a create/read/update/delete workflow. Draft upgrade notes are in `docs/releases/2.0.0.md`
- Docs: capture filters on a nested array must name the array (`data.orders.id | orders.status == 'pending'`); without the name the filter is ignored and the first item is returned. The README and the httpbin example showed the ineffective form
- Valid HTTP test files need no migration. A file is either HTTP or MCP; a directory can contain both. Using a field or method from the other kind fails validation with a message that says so
- `schema.json` now describes both kinds of file and selects by the presence of `mcp`. Its HTTP definitions moved under `$defs` (`HttpFile`); the schema URL is unchanged
- The JSON result shape is unchanged. A failed test can now carry both `error` and failed `assertions` (an MCP tool-error mismatch); console and JUnit output show both
- VS Code extension: MCP test files appear in Test Explorer and run through the CLI. Before running one, the extension asks for undefined `mcp.url`/`mcp.headers` variables (header values masked) and, for single tests, captured values used in `params`. Nothing is asked when every selected test is skipped
- New `--variables-stdin` flag: reads manual variables as one JSON object of strings from stdin, so secrets stay out of the process arguments. `--variables` is unchanged and wins for a duplicate key. The VS Code extension uses it for every value entered for an MCP test file
- **Breaking:** the CLI now requires Node.js 22 or later (`engines.node` is `>=22`, was `>=18.17`). Node.js 18 and 20 are end-of-life and no longer supported; stay on `@nanotiny/tiny-api-test` 1.x if you cannot upgrade yet. Node.js 24 is the default for development, builds and publishing, and CI runs on Node.js 22, 24 and 26
- The CLI package now depends on the official MCP client SDK (`@modelcontextprotocol/client` 2.6.0, Apache-2.0), pinned to an exact version. Only MCP test files load it
- The VS Code extension still runs inside VS Code's own runtime, but it starts the `tat` CLI with the Node.js found on your `PATH`, so that Node.js must be 22 or later. See the extension README for how to point it at a compatible CLI
- **Behavior change:** unknown keys on suites and tests (e.g. a misspelled `asserts`) now fail validation with exit code 2, matching `schema.json`. Previously the key was silently ignored and the test could pass with no assertions
- Unknown top-level keys (for example a `common:` key holding YAML anchors) are still accepted, with a warning. Keys starting with `x-` are allowed at the top level, on suites and on tests, with no warning
- The VS Code extension shows these schema errors on the file in Test Explorer before you run it
- `--timeout`, file-level `timeout` and per-test `timeout` must be integers between 1 and 2147483647 ms. Non-numeric or larger values used to make every request time out immediately (Node clamps larger timer delays to 1 ms)
- `--output` must be `console`, `json`, or `junit`; unknown values used to silently fall back to `console`
- The request timeout now also covers reading the response body, and a failed body read is reported as a test error instead of aborting the run
- Directory runs keep going when one file has a configuration problem (invalid file, env, setup, or missing variables), list it in console, JSON (`errors`) and JUnit (`<error>` testcase) output, and exit 2 at the end. Unexpected internal errors still stop the run
- A malformed `--variables` entry is reported once, before any file runs
- When a `setup` or `--env-cmd` command prints output that is not valid JSON, the error no longer repeats that output (it often contains tokens); it gives the size instead and tells you to send other messages to stderr
- Errors for invalid JSON/YAML test files and invalid JSON env files no longer quote the file's contents; they give the kind of error and its line and column (for example `duplicate key at line 2, column 34`). An invalid `method` value is no longer repeated in schema errors either
- JUnit output strips ANSI colour codes and characters XML 1.0 does not allow, so one coloured error message can no longer make the whole report unreadable
- Directory discovery skips `node_modules` and `.git`
- `{{constructor}}` and other inherited object property names no longer resolve to built-in values during interpolation

## 1.0.1

- Added repeatable `--variables key=value` support for isolated `tat run` test execution
- Fail isolated `--suite` + `--test` runs before any HTTP request when required variables are missing
- VS Code prompts for values normally captured by earlier tests when running a single test
- Improved missing-variable errors with suite names and clearer malformed test/env file messages
- Added prompt-variable coverage for JSON, YAML, external env files, skipped captures, and `setup` handling
- Hardened manual variable parsing with a null-prototype variable map
