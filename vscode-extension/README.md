# Tiny API Test — VS Code Extension

Run and explore [`tat`](https://www.npmjs.com/package/@nanotiny/tiny-api-test) API and MCP server test files in VS Code.

## Features

- **Test Explorer** — Suites and tests appear in VS Code's built-in Test Explorer panel with run buttons, pass/fail icons, and inline failure messages.
- **CodeLens** — `Run Suite ▶` and `Run Test ▶` buttons appear inline in `.tat.json`, `.tat.yml`, and `.tat.yaml` files.
- **JSON validation** — Schema-based IntelliSense and error highlighting in `.tat.json` files (powered by the published JSON Schema, no configuration needed).
- **YAML support** — Full support for `.tat.yml` and `.tat.yaml` test files with CodeLens and Test Explorer; use `tat: Validate File` to validate YAML files.
- **Validate command** — `tat: Validate File` from the Command Palette checks JSON or YAML test files without running any HTTP requests.
- **Output channel** — Full `tat` output appears in the *Tiny API Test* output channel, and Test Results show failed assertion actuals plus opted-in response status, headers, and body.
- **MCP test files** — Files with a root `mcp` object (tests using `tools/list` and `tools/call`) are discovered, validated and run like HTTP test files. The extension has no MCP engine of its own: it runs them through the `tat` CLI. See [Testing MCP Servers](https://www.npmjs.com/package/@nanotiny/tiny-api-test#testing-mcp-servers).
- **Single-test variable prompt** — When a `Run Test` action depends on a value normally captured by an earlier test, the extension prompts for that variable and forwards it to `tat` via `--variables` when the file does not rely on a `setup` command.

## Requirements

- The `tat` CLI, installed in the workspace or globally (command below).
- Node.js 22 or later for that CLI. The extension itself runs inside VS Code, but it starts `tat` as a separate process using the `node` (or `npx`) found on the `PATH` that VS Code was launched with — not VS Code's built-in runtime. See [Node.js version for the CLI](#nodejs-version-for-the-cli) if your default Node.js is older.

`tat` must be installed in the workspace or globally:

```bash
npm install --save-dev @nanotiny/tiny-api-test
```

Install the public `tat-create` skill with:

```bash
npx skills add https://github.com/nanotinydev/tat-skills
```

### What is the `tat-create` skill?

An agent skill is an add-on for an AI assistant that teaches it how to do one job well. In this case, `tat-create` helps the AI produce `tat` API test files from an API specification.

After installing the skill, you can ask the AI in your editor to create a `.tat.json`, `.tat.yml`, or `.tat.yaml` file by giving it the API specification. That specification can be an OpenAPI document, Swagger content, endpoint list, sample payloads, auth flow, or expected responses.

If the API requires authentication, `tat-create` can also generate tests that use a `setup` hook to fetch a token or other auth values before the suites run.

Example prompt:

```text
Use tat-create to generate a tat test file from this API specification.
Create suites for authentication, user profile, and order creation.
Add assertions for status codes, required fields, and capture any IDs needed by later tests.
If the API needs login, add a setup hook for authentication and reuse the token in later requests.
```

If the binary is not found automatically, set `tat.cliPath` in VS Code Settings to the full path.

When working inside this monorepo, the extension also auto-detects the CLI from `tat-cli/`.

### Node.js version for the CLI

The `tat` CLI requires Node.js 22 or later. The extension does not bundle Node.js or the CLI and does not use VS Code's built-in runtime to run tests: it starts whichever `tat` it resolves (`tat.cliPath`, the workspace `node_modules/.bin/tat`, a global `tat`, then `npx @nanotiny/tiny-api-test`), and that launcher runs on the `node` found on `PATH`.

- Check which Node.js VS Code sees: run `node --version` in a VS Code integrated terminal.
- If it is older than 22, make Node.js 22+ the default (for example `nvm use 24` or `nvm alias default 24`) and restart VS Code so it picks up the new `PATH`.
- If you cannot change the default, set `tat.cliPath` to a launcher that selects a compatible runtime itself — for example a small wrapper script that calls `/path/to/node24/bin/node /path/to/node_modules/@nanotiny/tiny-api-test/dist/cli.js "$@"`, or on Windows the `tat.cmd` that sits beside `node.exe` in a Node.js 22+ installation where `tat` is installed globally.

Limitation: the extension does not check the Node.js version itself. On an older Node.js, `npm` only warns about the unsupported engine at install time and the CLI may fail when it runs; the error is shown in the *Tiny API Test* output channel.

If validation fails after using a newly added test-file field, make sure the extension is resolving a `tat` CLI version that supports that schema. Update the workspace/global `@nanotiny/tiny-api-test` package or set `tat.cliPath` to the intended CLI build. JSON editor validation for `.tat.json` files is powered by the published `@nanotiny/tiny-api-test` schema.

Response status output is explicit:

```yaml
suites:
  - name: Users
    tests:
      - name: Get user
        url: https://api.example.com/users/1
        response:
          status: true
```

## Test file naming

The extension discovers files matching `**/*.tat.{json,yml,yaml}`. Name your test files with one of these extensions:
- `.tat.json` — JSON format (e.g. `auth.tat.json`)
- `.tat.yml` or `.tat.yaml` — YAML format (e.g. `smoke.tat.yml`)

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `tat.testFilePattern` | `**/*.tat.{json,yml,yaml}` | Glob pattern for discovering test files |
| `tat.cliPath` | *(auto)* | Path to the `tat` binary. Leave empty to auto-detect from `node_modules/.bin/tat`, `tat-cli/`, or `npx tat` |
| `tat.timeout` | `30000` | Timeout in ms for `tat` CLI invocations from the extension |
| `tat.insecureTls` | `false` | Pass `--insecure` to `tat run` to disable TLS certificate verification for trusted non-local development endpoints. Localhost HTTPS is handled automatically by the CLI. |

## Notes

- Running a single test from Test Explorer now keeps the run isolated to that test. Earlier tests in the suite are not executed automatically.
- If the selected test depends on a value normally captured by an earlier test, the extension prompts for it before launching `tat` and forwards it via `--variables` when the file does not use `setup`.
- For files that use `setup`, the extension skips prompting to avoid running `setup` during variable collection. `setup` only covers runtime environment resolution; it does not recreate values captured by earlier tests. When an isolated test requires captured values, run the full suite or pass them manually with `--variables`.
- The output channel shows the raw `--output json` payload from `tat`, useful for debugging.

### MCP test files

To try this without a server of your own, use the [MCP examples](https://github.com/nanotinydev/tat/tree/main/examples/mcp), which include a local one.

- MCP test files need a `tat` CLI version that supports them. An older CLI reports the file as invalid.
- Before a run of an MCP test file (file, suite or single test), the extension asks for each `{{variable}}` used in `mcp.url` or `mcp.headers` that the file's `env` does not define. Values for `mcp.headers` are masked while you type. Nothing is asked when the file uses `setup`, or when every selected test is skipped (the CLI makes no connection then either).
- Every value you enter for an MCP test file is sent to the CLI through its standard input (`--variables-stdin`), not on the command line, so a token is never visible in the process arguments or in the logged command. This needs a CLI that supports MCP test files; an older CLI is reported as too old instead of falling back to the command line. Values entered for HTTP test files are still forwarded via `--variables` (shown as `***` in the logged command) so that older CLIs keep working.
- For a single test, values normally captured by earlier tests are also asked for when the test's `params` use them.
- The extension never reads or displays values stored in env files while prompting.
- Test Results show the MCP result under *Response Body* when the test sets `response`. There is no response status or headers for MCP tests. A test that fails with both an error (for example a tool error) and failed assertions shows both.
- `tat: Validate File` does not contact the MCP server.
- Editor IntelliSense for `.tat.json` uses the published JSON Schema pinned by the extension. Until an extension release pins a schema version that includes MCP, the editor may underline the `mcp` object in `.tat.json` files even though the file is valid; Test Explorer and `tat: Validate File` use the CLI's own validation and are correct. YAML files are not affected.

