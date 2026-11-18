# Changelog

## Unreleased

- **Behavior change:** test files with unknown keys (e.g. a misspelled `asserts`) now fail validation with exit code 2, matching `schema.json`. Previously the key was silently ignored and the test could pass with no assertions
- `--timeout` must be a positive integer; a non-numeric value used to make every request time out immediately
- `--output` must be `console`, `json`, or `junit`; unknown values used to silently fall back to `console`
- The request timeout now also covers reading the response body, and a failed body read is reported as a test error instead of aborting the run
- Directory runs keep going when one file fails to load, report the failure on stderr, and exit 2 at the end
- Directory discovery skips `node_modules` and `.git`
- `{{constructor}}` and other inherited object property names no longer resolve to built-in values during interpolation

## 1.0.1

- Added repeatable `--variables key=value` support for isolated `tat run` test execution
- Fail isolated `--suite` + `--test` runs before any HTTP request when required variables are missing
- VS Code prompts for values normally captured by earlier tests when running a single test
- Improved missing-variable errors with suite names and clearer malformed test/env file messages
- Added prompt-variable coverage for JSON, YAML, external env files, skipped captures, and `setup` handling
- Hardened manual variable parsing with a null-prototype variable map
