# US-004 — Prove MCP integration and release readiness

- **Status:** Todo
- **Priority:** P1
- **Area:** MCP / Documentation / Distribution
- **Dependencies:** US-003
- **Started:** —
- **Completed:** —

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

- [ ] Examples run locally with no external servers, real credentials, costly services or live data; expected result and commands documented; fixture server cleaned up.
- [ ] Clean package smoke verifies HTTP and MCP via installed TAT binary, including SDK dependency packaging and supported Node minimum; CI passes supported runtime matrix and schema URL guard.
- [ ] VS Code extension package builds; a real VS Code smoke validates discovery, single-test run, variable prompting, failure display and existing HTTP discovery. If manual smoke is unavailable, record blocker rather than mark complete.
- [ ] Documentation includes schema examples, configuration/auth placeholders, timeout/error/pagination semantics, output/secret-handling caveats, CLI usage and troubleshooting; no unsupported features advertised.
- [ ] Proposed major release migration instructions cover Node 22 minimum, unchanged existing HTTP files and MCP opt-in; version/publish remains owner-gated. No production/test-tenant calls without approval.
- [ ] If owner approves an optional Kinnuvo smoke, use a designated test environment/tenant, read-only tools and injected token; log redacted outcome only. Not required for local MVP or to claim generic interoperability.

## Implementation notes

Review [epic](../epics/mcp-testing.md) and [AGENTS.md](../../AGENTS.md). Reuse packaging and contract harness; avoid inventing a second demo engine. Apply release-check skill and npm ci. No automated deployment/publish or credential acquisition in this story.

## Tests and evidence

- [ ] Examples run against deterministic local server
- [ ] npm run verify and npm run smoke:packaged-cli; supported Node matrix evidence
- [ ] Real VS Code manual smoke evidence and package build
- [ ] Documentation and release migration checklist
- [ ] Security/privacy impact checked
- **Evidence / commit / PR:** —

## Risks / blockers

If local editor/manual smoke cannot be performed, explicitly mark this story blocked on that check. Do not describe a proposed release or optional smoke as completed.
