# US-001 — Modernise the Node.js runtime baseline

- **Status:** Done
- **Priority:** P0
- **Area:** Engineering / Runtime / CI
- **Dependencies:** None
- **Started:** 2026-12-22
- **Completed:** 2026-12-22

## User story

As a TAT maintainer, I want to support maintained Node.js versions before adding the MCP SDK, so that security support and compatibility are explicit without mixing runtime migration with feature changes.

## Scope

- Minimum supported Node.js 22; default development, build and packaging Node.js 24.
- Set consistent engines metadata for the root workspace and published CLI; update lockfile with npm and add `.nvmrc` (24).
- Run CI regression checks on Node.js 22, 24 and 26. Align example, publication and smoke workflows/scripts where Node is selected.
- Review TypeScript build target, dependencies and VS Code extension binary resolution/runtime separately. Document how a VS Code user supplies a compatible external Node/CLI; do not blindly change the VS Code extension host engine.
- Document the breaking minimum-runtime change in README, CLI README and CHANGELOG.

## Out of scope

MCP dependencies, schema/protocol work, broad refactoring, publication, package version bump or changes to the tests' HTTP behaviors.

## Acceptance criteria

- [x] Fresh `npm ci` succeeds using declared supported Node versions; package/lockfile metadata agree and no global tool installation is required.
- [x] Node 22, 24 and 26 regression workflows run `npm run verify` successfully, with existing HTTP/JSON/YAML/extension contract coverage intact.
- [x] Default development version and Node selected by packaging/publish workflows are 24; matrix jobs do not publish artifacts to registries.
- [x] `npm run smoke:packaged-cli` passes on the default Node version and tests installation/execution on the minimum supported version (or add a targeted minimum-runtime smoke check).
- [x] Runtime requirement is documented as breaking; no version bump or publish. Node 18/20 are no longer declared supported.
- [x] VS Code extension uses the externally supported CLI runtime correctly; the existing CLI result/exit-code and binary-resolution contracts stay unchanged. Record any limitation and explicit checks.

## Implementation notes

Inspect root/CLI package.json, package-lock.json, .github/workflows, tsconfig/tsup config, scripts/smoke-packaged-cli.mjs, extension engine and binary resolution. Pin supported major versions; preserve npm ci. Review [Node.js releases](https://nodejs.org/en/about/previous-releases) and [AGENTS.md](../../AGENTS.md); follow applicable repo-local triage/release skills. This is a foundation story, not a dependency-update sweep.

## Tests and evidence

- [x] Clean npm ci / npm run verify for the supported matrix
- [x] npm run smoke:packaged-cli (default and minimum runtime evidence)
- [x] Extension contract harness and binary resolution considered
- [x] Documentation and changelog updated
- **Evidence / commit / PR:** PR [#22](https://github.com/nanotinydev/tat/pull/22), implementation commit `85edef3`.
  - CI run [50997132493](https://github.com/nanotinydev/tat/actions/runs/50997132493) on `85edef3`: `npm ci` + `npm run verify` passed on Node 22, 24 and 26 on both ubuntu-latest and windows-latest (6 jobs). `npm run smoke:packaged-cli` passed on the three ubuntu jobs; logs show Node v22.24.0 (minimum) and v26.15.0. Example CI (Node 24) and the schema URL guard also passed.
  - Local, Windows 11, each from a clean `npm ci`: Node 24.22.2 / npm 11.19.1 and Node 22.14.0 / npm 10.9.2. `npm run verify` passed on both (210 CLI tests, 56 extension/shared tests, 17 contract tests) and `npm run smoke:packaged-cli` passed on both. No global tools were installed.
  - Smoke script now installs the tarball with `--engine-strict`, checks the packaged `engines.node` equals the root value and checks `tat --version`, so the Node 22 job is the minimum-runtime install/execute check.
  - Metadata: root and CLI `engines.node` are `>=22`; root `package-lock.json` regenerated with `npm install --package-lock-only` (engines entries only); `tat-cli/package-lock.json` engines line corrected. No version bump, no publish.
  - Decisions: `tsup` target set to `node22`; `tsconfig` target left at ES2022; no dependency upgrades were needed.
  - VS Code extension: no source change. It spawns the CLI on the `node`/`npx` from `PATH`, so `esbuild` target `node18`, `engines.vscode` and `@types/node` (extension host) were left as they are. Binary resolution order, result parsing and exit-code handling are unchanged; extension tests and `tests/contracts` pass.
  - Gaps / limitations: Node 26 was verified in CI only (not installed locally). No Node 18/20 was available to observe the `--engine-strict` rejection directly. The extension does not check the external Node version; an older default Node fails at CLI run time, and the README documents how to supply a compatible Node/CLI. The publish workflows were edited to Node 24 but not run (publishing is out of scope).

## Risks / blockers

Users on Node 18/20 need to upgrade or remain on TAT 1.x. If an existing dependency/VS Code assumption prevents this baseline, report the exact incompatibility before introducing a policy exception.
