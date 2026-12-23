# US-004 — Prove MCP integration and release readiness

- **Status:** Done
- **Priority:** P1
- **Area:** MCP / Documentation / Distribution
- **Dependencies:** US-003
- **Started:** 2026-12-22
- **Completed:** 2026-12-23

## User story

As a TAT user, I want working MCP examples and a verified packaged CLI/VS Code integration, so that I can adopt MCP testing confidently and reproduce the results in CI.

## Scope

- Add runnable, deterministic example suites and a local test MCP server with setup instructions; include JSON and YAML, tools/list, tools/call, assertions, captures, expected errors, variable injection and authentication placeholders.
- Verify npm package installation, CLI execution and published schema consumption from a clean consumer workspace at supported runtime baseline; prove extension package builds, resolves CLI and renders MCP results. Manual VS Code smoke in a real window is recorded rather than claiming it from unit tests.
- Update repository/CLI/extension docs and website/agent authoring instructions as affected; clearly distinguish MCP from HTTP assertions, supported transport and current limitations.
- Produce release notes and a proposed 2.0.0 migration checklist. Optional authorized read-only Kinnuvo smoke is separate from deterministic test evidence.

## Out of scope

Actual release or version bump without owner approval; production data mutations or credentials; extra MCP transports/features, OAuth flows, automatic execution of arbitrary catalog tools.

## Acceptance criteria

- [x] Examples run locally with no external servers, real credentials, costly services or live data; expected result and commands documented; fixture server cleaned up.
- [x] Clean package smoke verifies HTTP and MCP via installed TAT binary, including SDK dependency packaging and supported Node minimum; CI passes supported runtime matrix and schema URL guard.
- [x] VS Code extension package builds; a real VS Code smoke validates discovery, single-test run, variable prompting, failure display and existing HTTP discovery. If manual smoke is unavailable, record blocker rather than mark complete.
- [x] Documentation includes schema examples, configuration/auth placeholders, timeout/error/pagination semantics, output/secret-handling caveats, CLI usage and troubleshooting; no unsupported features advertised.
- [x] Proposed major release migration instructions cover Node 22 minimum, unchanged existing HTTP files and MCP opt-in; version/publish remains owner-gated. No production/test-tenant calls without approval.
- [ ] If owner approves an optional Kinnuvo smoke, use a designated test environment/tenant, read-only tools and injected token; log redacted outcome only. Not required for local MVP or to claim generic interoperability.

- [x] (Added 2026-12-23 by the owner in PR 25) A stateful create/read/update/read/delete workflow passes with the existing `tools/call`, capture, interpolation, assertion and expected-error features, without core changes. Reads after create and update verify stored state; the read after delete verifies the specific not-found error. State is isolated per server instance, repeated runs pass, nothing is left behind, and the server stops after a failed run.
- [x] (Added 2026-12-23) Packaged smoke, schema and extension discovery checks include the new file, and the Windows/Linux Node 22/24/26 CI matrix is green with it.

## Implementation notes

Review [epic](../epics/mcp-testing.md) and [AGENTS.md](../../AGENTS.md). Reuse packaging and contract harness; avoid inventing a second demo engine. Apply release-check skill and npm ci. No automated deployment/publish or credential acquisition in this story.

## Tests and evidence

- [x] Examples run against deterministic local server
- [x] npm run verify and npm run smoke:packaged-cli; supported Node matrix evidence
- [x] Real VS Code smoke evidence and package build (scripted input, see below)
- [x] Documentation and release migration checklist
- [x] Security/privacy impact checked
- **Evidence / commit / PR:** commit `5328dbd`, PR [nanotinydev/tat#25](https://github.com/nanotinydev/tat/pull/25)

### Evidence (2026-12-22, local, Windows)

**CI on `5328dbd`:** [run 51107484482](https://github.com/nanotinydev/tat/actions/runs/51107484482) passed on Node 22, 24 and 26, on Linux and Windows. Each job runs `npm run verify` and the packaged smoke; the extension package builds in the Ubuntu / Node 24 job. The schema URL guard and Example CI passed too.

Local checks:

| Check | Node 24.22.2 | Node 22.14.0 |
|---|---|---|
| Lint and build (CLI, extension, shared) | exit 0 | exit 0 |
| CLI tests | 374 passed | 374 passed |
| Extension and shared tests | 102 passed | 102 passed |
| Contract tests (5 new, for the examples) | 54 passed | 54 passed |
| `npm run smoke:packaged-cli` | passed | passed |

The parts of `npm run verify` were run as separate parallel commands after one build, not through the `verify` script itself; CI runs the script. The schema URL guard's script was run locally on the staged files: exit 0.

- **Examples:** `examples/mcp/run.mjs` uses a local server on a free port and checks 9 passing tests, 4 documented failures (exit 1), a missing token (exit 2), JUnit output, that the token never appears in output, and that no MCP session is left open.
- **Clean package smoke:** `scripts/smoke-packaged-cli.mjs` now runs those examples with the CLI installed from the tarball in an empty workspace, runs the installed `tat` command, and checks the packaged `schema.json` against every example. CI now runs it on Windows as well as Linux, and builds the extension package.
- **VS Code smoke:** VS Code 1.151.1, real window, separate profile, extension installed from the built `.vsix`, CLI installed from the tarball in the workspace. Input was scripted (mouse and keyboard events through the debugging port), not typed by a person; results were read from the window and from screenshots.

  | Checked | Result |
  |---|---|
  | Discovery | 3 MCP files (YAML and JSON) and 1 HTTP file listed; Run links shown |
  | Single test | *First page of tools* passed; `token` asked for in a masked field |
  | Captured value | *Second page of tools* alone asked for `token`, then `cursor` (naming the earlier test), and passed |
  | Failures | 4 failures with the right messages in Test Results; assertion failure shown inline |
  | HTTP file | Ran and passed without a prompt |
  | JSON file | 3 passed; response body shown |
  | `tat: Validate File` | "valid (1 warning)" |

- **Migration notes:** `docs/releases/2.0.0.md`. The behaviour table comes from running published 1.0.6 and this build on the same files.
- **Security / privacy:** the server listens on loopback only and holds made-up data; the only token is a published dummy value; test files contain a placeholder. No production or Kinnuvo call was made (the optional smoke is not approved and not run). No version bump, no publish.

**Found and fixed on the way**

- A capture filter on a nested array is ignored unless it names the array, and silently returns the first item. The README and `httpbin-full.tat.json` showed the ineffective form. Both corrected, rule documented.
- The extension package contained its source map, `CLAUDE.md` and `.gitignore`, because `!dist/` in `.vscodeignore` undid the `*.map` rule. It now holds only runtime files (92 KB, was 246 KB).

**Review follow-up (PR 25, 2026-12-23)**

- P2, negative examples only counted: a wrong token also gave 4 failures and exit 1. `examples/mcp/run.mjs` now checks the reason each named test fails, and separately checks that a wrong token is reported as HTTP 401 and is not accepted as the documented failures.
- P2, token on the command line: the main MCP example in the CLI README now sends it with `--variables-stdin`. The Bash and PowerShell (7 and 5.1) commands were run against the example server. Two other README spots with the same problem were corrected.
- P3, release checklist: added the extension version, lockfiles, changelog and post-publish check, and removal of the root README notice.

After these fixes, all local checks in the table above were repeated on both Node versions with the same results.

**Stateful write-tool example (owner request in PR 25, 2026-12-23)**

- `examples/mcp/suites/tasks.tat.yml` (6 tests) and four task tools in the example server, with input schemas and read-only/destructive hints. The tools were added to the last page, so the existing pagination assertions are unchanged. No change under `tat-cli/src`.
- `examples/mcp/run.mjs` expects 15 passing tests and runs them twice on one server. It checks the step order, that both reads return the generated ID, the stored status change (`open`, then `done`), the exact not-found error, a different ID on each run, and that no task is left. `EXAMPLE_FILES` is now the one file list for the runner, packaged smoke, schema check and extension discovery tests.
- New contract tests: the server stops after a failed run, tasks are separate per server instance, and every file in the folder is listed.
- Mutation check: an update that is not stored, a delete that does nothing, and a different not-found text each make the run fail.
- Local results on Node 24.22.2 and 22.14.0: lint and build exit 0; 374 CLI, 102 extension/shared and 58 contract tests passed; packaged smoke passed.
- The VS Code window smoke above was not repeated for this file; the contract tests cover its discovery by the extension.
- CI on `64ddc61`: [run 51238783274](https://github.com/nanotinydev/tat/actions/runs/51238783274) passed on Node 22, 24 and 26, on Linux and Windows; the schema URL guard and Example CI passed too.

**Known gaps**

- The public `tat-create` skill lives in another repository and still generates HTTP files only; it is on the release checklist. Agent guidance in this repository is in `AGENTS.md`.
- The website deploys on every push to `main`, before any npm release, so its MCP text is labelled "coming in 2.0.0".

## Risks / blockers

If local editor/manual smoke cannot be performed, explicitly mark this story blocked on that check. Do not describe a proposed release or optional smoke as completed.
