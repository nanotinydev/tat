# Changelog

## Unreleased

- **Breaking:** the CLI now requires Node.js 22 or later (`engines.node` is `>=22`, was `>=18.17`). Node.js 18 and 20 are end-of-life and no longer supported; stay on `@nanotiny/tiny-api-test` 1.x if you cannot upgrade yet. Node.js 24 is the default for development, builds and publishing, and CI runs on Node.js 22, 24 and 26
- The CLI package now depends on the official MCP client SDK (`@modelcontextprotocol/client` 2.6.0, Apache-2.0), pinned to an exact version, in preparation for MCP server testing. Nothing user-facing uses it yet: there is no new test-file syntax, flag or output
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
