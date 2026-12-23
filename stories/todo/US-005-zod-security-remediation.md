# US-005 — Remediate Zod validation resource-exhaustion advisory

- **Status:** Todo
- **Priority:** P1 (next security maintenance story)
- **Area:** Security / Dependencies / Shared schema / CLI / VS Code
- **Dependencies:** US-004
- **Started:** —
- **Completed:** —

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

- [ ] Reproduce the finding on a clean baseline, with exact resolved Zod versions, dependency tree, affected advisory ID, and a documented exposure assessment for CLI, shared package and extension. Distinguish the single advisory from npm's dependent-package entries.
- [ ] Direct and resolved production Zod dependencies relevant to the shipped CLI/shared code and extension bundle are patched. In a clean installation of the packed candidate CLI, `npm audit --omit=dev --json` no longer reports GHSA-mrhx-c7xc-m3w5. Verify the extension artifact separately, including bundled dependencies; investigate and document remaining findings instead of requiring unrelated remediation.
- [ ] JSON/YAML HTTP and MCP validation, schema parity, assertion/capture behavior, result contracts, unknown fields, error handling, exit codes, and extension parsing/discovery remain compatible with 2.0.0. Add targeted migration/regression tests, including safe bounded invalid-collection cases for relevant validation paths.
- [ ] `npm run verify`, `npm run test:contracts`, `npm run examples:mcp` and `npm run smoke:packaged-cli` pass; extension packaging and supported Windows/Linux Node 22/24/26 CI matrix pass. Record commands, exact results and artifact evidence. If extension behavior changes, perform and record a real VS Code smoke or explicitly mark that evidence blocked.
- [ ] Lockfiles are coherent; clean installs are reproducible. No unscoped/floating schema URLs, secret leakage, new public contract changes or advisory suppression introduced.
- [ ] Changelog and release recommendation describe the remediation, compatibility and residual risks. If implementation requires a breaking public change, obtain owner approval before proceeding. Patch distribution, version bumps and skill updates remain owner-gated.

## Implementation notes

- Follow [AGENTS.md](../../AGENTS.md), relevant Rules and repo-local `tat-change-triage`, `tat-contract-guard`, `tat-harness-engineer` and `tat-release-check` skills.
- Inspect `packages/tat-shared/src/testFileSchema.ts`, `packages/tat-shared/src/contracts.ts`, `tat-cli/src/schema.ts`, the CLI runner and extension contract parser. Zod v3 to v4 is a major dependency migration; verify compatibility rather than replacing the package version alone.
- Use official Zod migration/API guidance and verify current registry metadata. Keep the scope focused on the advisory and migration-related fixes.
- One implementation PR: branch `feature/US-005-zod-security-remediation`, move this story to `doing/` and then `done/` only when verified; retain evidence. No automatic publish.

## Tests and evidence

- [ ] Baseline and candidate audit/dependency trees (workspace, packed consumer CLI, extension bundle)
- [ ] Unit and schema parity regression tests
- [ ] HTTP/MCP and extension contract tests
- [ ] Local MCP examples including read/write lifecycle and expected failures
- [ ] Packaged CLI smoke, VS Code package verification, CI runtime matrix
- [ ] Security/privacy impact assessment and changelog/release recommendation
- **Evidence / commit / PR:** —

## Risks / blockers

Zod 4 migration can change runtime validation and inferred types; the shared schema feeds both shipped surfaces. The exact reachability and any transitive/peer dependency constraints must be investigated. If the patched version is unavailable, audit cannot be cleared, or compatibility cannot be preserved, record the blocker with evidence and request a decision; do not mark Done.
