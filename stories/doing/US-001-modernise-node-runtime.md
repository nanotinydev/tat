# US-001 — Modernise the Node.js runtime baseline

- **Status:** Doing
- **Priority:** P0
- **Area:** Engineering / Runtime / CI
- **Dependencies:** None
- **Started:** 2026-12-22
- **Completed:** —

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

- [ ] Fresh `npm ci` succeeds using declared supported Node versions; package/lockfile metadata agree and no global tool installation is required.
- [ ] Node 22, 24 and 26 regression workflows run `npm run verify` successfully, with existing HTTP/JSON/YAML/extension contract coverage intact.
- [ ] Default development version and Node selected by packaging/publish workflows are 24; matrix jobs do not publish artifacts to registries.
- [ ] `npm run smoke:packaged-cli` passes on the default Node version and tests installation/execution on the minimum supported version (or add a targeted minimum-runtime smoke check).
- [ ] Runtime requirement is documented as breaking; no version bump or publish. Node 18/20 are no longer declared supported.
- [ ] VS Code extension uses the externally supported CLI runtime correctly; the existing CLI result/exit-code and binary-resolution contracts stay unchanged. Record any limitation and explicit checks.

## Implementation notes

Inspect root/CLI package.json, package-lock.json, .github/workflows, tsconfig/tsup config, scripts/smoke-packaged-cli.mjs, extension engine and binary resolution. Pin supported major versions; preserve npm ci. Review [Node.js releases](https://nodejs.org/en/about/previous-releases) and [AGENTS.md](../../AGENTS.md); follow applicable repo-local triage/release skills. This is a foundation story, not a dependency-update sweep.

## Tests and evidence

- [ ] Clean npm ci / npm run verify for the supported matrix
- [ ] npm run smoke:packaged-cli (default and minimum runtime evidence)
- [ ] Extension contract harness and binary resolution considered
- [ ] Documentation and changelog updated
- **Evidence / commit / PR:** —

## Risks / blockers

Users on Node 18/20 need to upgrade or remain on TAT 1.x. If an existing dependency/VS Code assumption prevents this baseline, report the exact incompatibility before introducing a policy exception.
