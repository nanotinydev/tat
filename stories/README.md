# TAT file-based user story system

Git is the backlog source of truth. This lightweight workflow follows the Family OS story lifecycle.

- [todo/](todo/) — planned work, in dependency order.
- `doing/` — active work; prefer one story at a time.
- `done/` — completed and verified work (with evidence).
- `cancelled/` — cancelled work; retain the original ID and rationale.
- [_template.md](_template.md) — story format.
- [MCP Testing epic](epics/mcp-testing.md) — design and delivery sequence.

## Lifecycle

1. Pick the first unblocked Todo story. Read the story, [AGENTS.md](../AGENTS.md), applicable `.codex/skills/` and `Rules/` before changing code.
2. Branch from current main as `feature/US-###-slug`. Move the same story file to `doing/`, change Status to Doing and record Started.
3. Implement only the identified scope. Update the relevant shared contract, schema, documentation, contract fixtures and tests in the same PR where applicable.
4. Record exact test commands, results, gaps and commit/PR evidence. Tick an acceptance criterion only when verified. Move the file to `done/`, set Status Done and Completed only after all required evidence exists. A failure or missing test is a blocker, not completion.
5. Merge each story separately before starting its dependent story; do not publish packages or run against live customer/household data without explicit owner approval.

Story IDs never change. Status comes from the individual file and its folder; no duplicated manually maintained status index. Empty lifecycle folders will appear when the first story is moved there.

## Execution order

| Story | Objective |
|---|---|
| [US-001](todo/US-001-modernise-node-runtime.md) | Establish a supported Node runtime and CI baseline |
| [US-002](todo/US-002-mcp-client-foundation.md) | Build an isolated MCP client adapter |
| [US-003](todo/US-003-mcp-tools-testing.md) | Deliver tools/list and tools/call using existing TAT test syntax and reports |
| [US-004](todo/US-004-mcp-integration-release-readiness.md) | Prove packaged CLI, extension and release readiness |
| [US-005](todo/US-005-zod-security-remediation.md) | Assess and remediate the Zod security advisory while preserving HTTP/MCP and VS Code compatibility |

This table is a starting sequence, not a status tracker. Resolve story paths by ID after a move. No implementation, deployment or release is implied by the backlog itself.
