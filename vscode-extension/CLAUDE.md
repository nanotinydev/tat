# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build        # bundle src/ → dist/extension.js via esbuild (CJS)
npm run build:watch  # same, with watch mode
npm run lint         # type-check only (tsc --noEmit), no emit
npm run test         # run the extension unit tests through Vitest
npm run package      # produce tat-test-runner-x.x.x.vsix for distribution
```

Press **F5** in VS Code (with this folder open) to launch an Extension Development Host for manual testing.

## Architecture

This is a VS Code extension that integrates the `tat` CLI into the Test Explorer UI. It is a **separate CJS package** and may only consume shared runtime contracts/helpers through the internal `@tat/shared` workspace package. It must not deep-import CLI source files.

### Build

esbuild bundles everything into a single `dist/extension.js`. Key constraints:
- `format: 'cjs'` — VS Code extension host uses `require()`, not ESM.
- `external: ['vscode']` — `vscode` is provided by the host; never bundle it.
- All other non-`vscode` deps are bundled in, including the shared parser/runtime helpers pulled in through `@tat/shared`.

### Source files

| File | Responsibility |
|------|----------------|
| `src/extension.ts` | `activate()` / `deactivate()` — wires `TatTestController`, `TatCodeLensProvider`, and the 4 commands |
| `src/types.ts` | Type-only re-exports of `RunResult`, `SuiteResult`, `TestResult`, `AssertionResult` from `@tat/shared` |
| `src/fileParser.ts` | Uses shared `parseTatFileContent()` / `isTatFile()` helpers from `@tat/shared` for structure, then adds VS Code-specific `Range` mapping. Also runs the shared `validateTatFile()` (the same schema the CLI enforces) and returns `schemaError`, which `testController.ts` shows on the file TestItem. |
| `src/tatRunner.ts` | Invokes the `tat` CLI as a child process. Handles binary resolution, Windows `.cmd` wrapping, exit codes, and validates JSON output with `RunResultSchema` from `@tat/shared` |
| `src/testController.ts` | VS Code Testing API — discovers `*.tat.{json,yml,yaml}` files, builds the TestItem tree (file → suite → test), runs tests, maps results back to TestItems, populates the TEST RESULTS panel via `run.appendOutput()`. |
| `src/codeLens.ts` | `TatCodeLensProvider` — "Run Suite ▶" / "Run Test ▶" CodeLens buttons above each suite and test in `.tat.json`, `.tat.yml`, and `.tat.yaml` files. |

### tat binary resolution (tatRunner.ts)

`resolveTatBinary()` tries in order:
1. `tat.cliPath` setting (if set; `.js` path → runs with `node`)
2. `node_modules/.bin/tat[.cmd]` in each workspace folder
3. `tat-cli/node_modules/.bin/tat[.cmd]` or `tat-cli/dist/cli.js` in the repo root workspace
4. `where tat` / `which tat` on PATH (covers `npm link` and global installs)
5. `npx tat` as last resort

On Windows, `.cmd` files cannot be spawned directly by `execFile` — `resolveExec()` wraps them as `cmd.exe /c <file> <args>`.

### Exit code contract

- Exit 0 → all tests passed; stdout is valid `RunResult` JSON.
- Exit 1 → test failures; stdout **still contains valid `RunResult` JSON** — do not throw.
- Exit 2 → config/validation error; stderr has the message.

The extension must keep these assumptions aligned with:
- `packages/tat-shared/src/contracts.ts`
- `tests/contracts/`
- `Rules/project-tat-cli-exit-codes.md`

### TestItem ID scheme

```
file-level:  <fileUri.toString()>
suite-level: suite::<fileUri>::<suiteName>
test-level:  test::<fileUri>::<suiteName>::<testName>
```

### TEST RESULTS panel

The left pane ("output") is populated with `run.appendOutput()` in `handleRunRequest`. It shows a per-test summary with pass/fail icons, duration, failed assertion details including actual operand values when provided by the CLI, and optional `responseStatus` / `responseHeaders` / `responseBody` when the test's `response` property enables them.

### Key Windows gotchas

- `.cmd` binaries need `cmd.exe /c` — handled by `resolveExec()`.
- `npm link` creates symlinks; `process.argv[1]` in the tat CLI holds the symlink path. The CLI uses `realpathSync` on both sides of the ESM main-guard comparison to handle this.
- `where tat` returns multiple lines (bare name + `.cmd`); the `.cmd` variant is preferred.

## Settings contributed

| Setting | Default | Purpose |
|---------|---------|---------|
| `tat.testFilePattern` | `**/*.tat.{json,yml,yaml}` | Glob for test file discovery |
| `tat.cliPath` | `""` | Override path to tat binary |
| `tat.timeout` | `30000` | CLI invocation timeout (ms) |
| `tat.insecureTls` | `false` | Pass `--insecure` to `tat run` for trusted non-local development endpoints with self-signed certificates. Localhost HTTPS is handled automatically by the CLI. |
