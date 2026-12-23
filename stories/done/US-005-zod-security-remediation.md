# US-005 — Remediate Zod validation resource-exhaustion advisory

- **Status:** Done
- **Priority:** P1 (next security maintenance story)
- **Area:** Security / Dependencies / Shared schema / CLI / VS Code
- **Dependencies:** US-004
- **Started:** 2026-12-23
- **Completed:** 2026-12-23

## User story

As a TaT user, I want the CLI and VS Code integration to use supported, patched schema-validation dependencies and handle invalid input predictably, so that I can continue testing HTTP APIs and MCP tools without relying on a dependency flagged for resource exhaustion.

## Context and initial evidence

On 2026-12-23, while validating the separate [tat-create upgrade](https://github.com/nanotinydev/tat-skills/pull/2), a fresh temporary npm install containing published `@nanotiny/tiny-api-test@2.0.0` and the demo-only `@modelcontextprotocol/server@2.6.0` reported two high-severity entries: `zod` and its dependent CLI. They represent **one underlying advisory**, not two independent vulnerabilities.

- Advisory: [GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). The advisory lists affected versions below 4.6.6 and 4.6.6 as patched; confirm the current advisory and available stable release at implementation time.
- Current main declares `zod: ^3.22.0` in both `tat-cli/package.json` and `packages/tat-shared/package.json`. The extension consumes the shared package and may bundle its validator.
- npm audit reports no automatic fix for the existing CLI dependency range. The exposure of TaT's actual validation paths has **not yet been established**; dependency presence does not prove remote exploitability.
- The 2.0.0 skill's HTTP/MCP examples already passed validation and local smoke tests. No live service or customer data was used.

## Scope

1. Reproduce and record the advisory against current main's lockfiles and a clean consumer installation of the published CLI. Record the resolved versions, dependency paths and audit metadata (including production versus dev-only findings).
2. Trace validation entry points and trust boundaries in CLI/shared/extension: parsed JSON/YAML test files, runtime variables and shared result-contract parsing, and any MCP/HTTP result paths subject to Zod validation. Identify which paths process externally controlled data and which run only locally. Document actual availability impact, assumptions and any residual exposure.
3. Prefer migrating the direct Zod dependencies together to a stable, verified patched release (at least 4.6.6 according to the current advisory), adjusting Zod API usage and inferred types as necessary. Inspect all manifests, root/package lockfiles, workspace dependency resolution and SDK peer compatibility. If patched migration cannot preserve compatibility, stop and seek owner review of alternatives; do not silently suppress the advisory.
4. Preserve the public file schema and CLI/extension contracts. Review validation error handling, record/key semantics, optional/default fields, unknown-key policy, and types against existing behavior. Where appropriate, add bounded-input regression coverage without generating destructive memory loads or silently truncating valid input.
5. Verify the distributable artifacts, not just workspace dependency resolution: packed CLI installed in a clean project and built/packaged extension. Ensure bundled validators and installed production dependency paths no longer use affected Zod versions. Keep remote schema references scoped and version-pinned; no change to the 2.0.0 file format is expected.
6. Prepare a patch-release recommendation and concise changelog/release evidence, including security impact and any necessary follow-up for the skill and extension. Both currently target 2.0.0; coordinate updates only after the patched release is approved and available.

## Out of scope

- Publishing npm/Marketplace artifacts, changing release versions or updating external skill schema pins without explicit owner approval.
- New HTTP/MCP features, broad unrelated dependency upgrades or schema redesign.
- Live customer/household data, production calls, secrets, or resource-exhaustion tests against remote services.
- Claiming the vulnerability is exploitable or fully mitigated without evidence; masking audit results, forced audit fixes or unsafe dependency overrides.

## Acceptance criteria

- [x] Reproduce the finding on a clean baseline, with exact resolved Zod versions, dependency tree, affected advisory ID, and a documented exposure assessment for CLI, shared package and extension. Distinguish the single advisory from npm's dependent-package entries.
- [x] Direct and resolved production Zod dependencies relevant to the shipped CLI/shared code and extension bundle are patched. In a clean installation of the packed candidate CLI, `npm audit --omit=dev --json` no longer reports GHSA-mrhx-c7xc-m3w5. Verify the extension artifact separately, including bundled dependencies; investigate and document remaining findings instead of requiring unrelated remediation.
- [x] JSON/YAML HTTP and MCP validation, schema parity, assertion/capture behavior, result contracts, unknown fields, error handling, exit codes, and extension parsing/discovery remain compatible with 2.0.0. Add targeted migration/regression tests, including safe bounded invalid-collection cases for relevant validation paths.
- [x] `npm run verify`, `npm run test:contracts`, `npm run examples:mcp` and `npm run smoke:packaged-cli` pass; extension packaging and supported Windows/Linux Node 22/24/26 CI matrix pass. Record commands, exact results and artifact evidence. If extension behavior changes, perform and record a real VS Code smoke or explicitly mark that evidence blocked.
- [x] Lockfiles are coherent; clean installs are reproducible. No unscoped/floating schema URLs, secret leakage, new public contract changes or advisory suppression introduced.
- [x] Changelog and release recommendation describe the remediation, compatibility and residual risks. If implementation requires a breaking public change, obtain owner approval before proceeding. Patch distribution, version bumps and skill updates remain owner-gated.

## Implementation notes

- Follow [AGENTS.md](../../AGENTS.md), relevant Rules and repo-local `tat-change-triage`, `tat-contract-guard`, `tat-harness-engineer` and `tat-release-check` skills.
- Inspect `packages/tat-shared/src/testFileSchema.ts`, `packages/tat-shared/src/contracts.ts`, `tat-cli/src/schema.ts`, the CLI runner and extension contract parser. Zod v3 to v4 is a major dependency migration; verify compatibility rather than replacing the package version alone.
- Use official Zod migration/API guidance and verify current registry metadata. Keep the scope focused on the advisory and migration-related fixes.
- One implementation PR: branch `feature/US-005-zod-security-remediation`, move this story to `doing/` and then `done/` only when verified; retain evidence. No automatic publish.

## Tests and evidence

- [x] Baseline and candidate audit/dependency trees (workspace, packed consumer CLI, extension bundle)
- [x] Unit and schema parity regression tests
- [x] HTTP/MCP and extension contract tests
- [x] Local MCP examples including read/write lifecycle and expected failures
- [x] Packaged CLI smoke, VS Code package verification
- [x] CI runtime matrix
- [x] Security/privacy impact assessment and changelog/release recommendation
- **Evidence / commit / PR:** commits `1e34a62`, `9831c0d`, `05dc688`; PR [nanotinydev/tat#32](https://github.com/nanotinydev/tat/pull/32)

### Evidence (2026-12-23, local, Windows, Node 24.22.2, npm 11.19.1)

**Advisory.** GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404, high, affected `< 4.6.6`, first patched 4.6.6. Latest stable is 4.6.7 (MIT), and the MCP SDK 2.6.0 accepts `zod ^4.2.0`.

| | Baseline | Candidate |
|---|---|---|
| Clean install of the CLI, `npm audit --omit=dev` | published 2.0.0: 2 high (`zod` 3.25.76, and the CLI because it depends on it): one advisory | packed tarball: 0 findings |
| Zod copies in that install | 3.25.76 (CLI), 4.6.7 twice (SDK) | one 4.6.7, shared |
| Workspace, production | 2 high: `zod`, `undici` | 1 high: `undici` |
| Workspace, including dev | 31 | 30, no `zod` |
| Extension bundle | Zod 3 modules, 436 KB | Zod 4.6.7 only, 510 KB |

**Remaining findings, not caused by Zod.** `undici` is locked at a vulnerable version in the root lockfile, but `^6.25.0` lets a clean install of the CLI pick a patched one, so consumers are not affected (0 findings above). The others are development tools (`vitest`, `esbuild`, `@vscode/vsce` and their dependencies) that are not shipped. Out of scope here.

**Exposure.** Zod records one issue per invalid entry, so the cost is memory on the machine running TaT. It needs an input of many thousands of invalid entries.

| Path | Who controls the data | Before | Now |
|---|---|---|---|
| Test file validation, CLI | author of the local file | 200,000 bad entries: 97-372 MB extra heap, one output line each | about 100 problems, 3-51 MB |
| Test file validation, extension | author of any test file in an opened workspace; runs on discovery, without a click | same | same limit |
| `RunResult` parsing, extension | the CLI that the extension started | same | same limit |
| HTTP response bodies, `--variables`, env files, setup output | remote server or local | not validated with Zod | unchanged |
| MCP responses | remote MCP server | validated inside the SDK with its own Zod 4.6.7 | unchanged |

No remote path through TaT's own schemas was found. Memory exhaustion was not attempted; the figures are from 200,000-entry inputs.

**The upgrade alone was not enough.** The upstream fix ([zod#6652](https://github.com/colinhacks/zod/pull/6652)) checks a collection's maximum size first and leaves unbounded collections unchanged. TaT declares no maximum. With only the version changed, 200,000 invalid entries made Zod 4 throw `RangeError: Maximum call stack size exceeded`, where Zod 3 returned an error. `boundedArray` / `boundedStringRecord` stop after about 100 problems and say so. Valid files of any size are still accepted.

**Compatibility.** Old and new validators were compared on about 71,000 mutated test files and results, built from the contract fixtures and two hand-written files:

- No accept/reject or output-data difference in these cases. `Infinity` in a result was excluded because JSON cannot carry it.
- Found and fixed: Zod 4 required `actual[].value`, which JSON output omits when an operand is undefined. The extension would have rejected the result of an ordinary failed assertion on a missing field. Now covered by a contract test with the built CLI.
- Found in review of PR 32 and fixed: YAML tags produce native objects (`!!timestamp` a Date, `!!set` a Set, `!!omap` a Map, `!!binary` a Buffer), and Zod 4's `z.object` and the replacement map check accepted them as empty objects. The review reported `env`; `headers`, `capture`, `response` and `tools/list` `params` were affected too. `recordInput()` now guards every test-file object. Checked with 126 real YAML-tag cases against 2.0.0.
- One intended difference: `arguments: !!binary ...` on `tools/call` is now rejected. 2.0.0 accepted it and passed the raw Node buffer internals to the tool.
- Error wording is kept by `validationMessage`. About 480 of the test-file cases, mostly files with several mistakes, list an additional correct message.
- Found in review of PR 32 and fixed: `z.record` drops a `__proto__` key before its value is checked, so `{"env":{"__proto__":123},"suites":[]}` was accepted while 2.0.0 and `schema.json` reject it. String maps now check the original entries, and a valid `__proto__` entry is still left out of the output. Covered for `env`, `headers`, `capture` and `mcp.headers`, in JSON and YAML and against `schema.json`.

**Checks on the final code**

| Command | Result |
|---|---|
| `npm ci` | exit 0, one Zod version |
| `npm run verify` (includes `test:contracts`) | exit 0: 384 CLI, 149 extension and shared, 59 contract tests |
| `npm run examples:mcp` | exit 0: 15 passed, 4 expected failures, task lifecycle twice |
| `npm run smoke:packaged-cli` | exit 0 |
| `vsce package --no-dependencies` | 114 KB VSIX |

**CI on `05dc688`:** [run 51360189666](https://github.com/nanotinydev/tat/actions/runs/51360189666) passed on Node 22, 24 and 26, on Linux and Windows. Each job runs `npm run verify` and the packaged smoke; the extension package builds in the Ubuntu / Node 24 job. The schema URL guard and Example CI passed too.

**VS Code smoke.** Run on `1e34a62` and repeated on `05dc688`. VS Code 1.151.1, real window, throwaway profile, extension loaded from the unpacked VSIX, CLI from the packed tarball, driven by a script. CodeLens discovery worked for an HTTP, an MCP and a 200,000-problem file. Running the HTTP file showed one pass and the undefined-operand failure; running the MCP file reported its unreachable server; validating the large file showed the bounded report; validating a file with `env: !!timestamp 2026-12-23` reported `env: Invalid input`. Test Explorer was not inspected visually.

**MCP server responses.** A local server returned 200,000 invalid tools: exit 1 with the fixed "invalid MCP response" text, the same as 2.0.0. TaT does not limit response size, so a server can still make the CLI use memory in proportion to what it sends.

### Release recommendation (owner)

Publish a CLI patch release, then an extension patch release. `main` already carries 2.0.1 for both and neither is published, so no version change is needed; this story changed none. The file format and `schema.json` are unchanged, so the 2.0.0 schema pins in the extension, docs and `tat-create` skill can stay. Before publishing, rename "Unreleased" in both changelogs. Users get the fix only once the release is out.

## Risks / blockers


Zod 4 migration can change runtime validation and inferred types; the shared schema feeds both shipped surfaces. The exact reachability and any transitive/peer dependency constraints must be investigated. If the patched version is unavailable, audit cannot be cleared, or compatibility cannot be preserved, record the blocker with evidence and request a decision; do not mark Done.
