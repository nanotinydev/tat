---
tags:
  - rule
  - rule/project/tat
created: 2026-04-24
updated: 2026-12-23
scope: project/tat
status: active
---

# Test file parsing and schema compatibility must stay aligned

## Rule

The supported file extensions and raw parsing behavior for `.tat.json`, `.tat.yml`, and `.tat.yaml` must remain aligned across:

- `packages/tat-shared/src/fileFormat.ts`
- `tat-cli/src/schema.ts`
- `tat-cli/schema.json`
- `vscode-extension/src/fileParser.ts`
- `vscode-extension/src/promptVariables.ts`

## HTTP and MCP file kinds

- A file is an MCP test file exactly when it has a root `mcp` key; otherwise it is an HTTP test file. There are no mixed files, and existing HTTP files must keep validating and running without migration.
- Each kind has its own strict schema. Fields and methods of the other kind are rejected; unknown keys are rejected on suites, tests, `mcp` and `params`; `x-` keys stay allowed; unknown top-level keys only warn.
- `packages/tat-shared/src/testFileSchema.ts` (Zod) and `tat-cli/schema.json` must accept and reject the same files. `tat-cli/tests/schemaSync.test.ts` enforces this with property parity and by running both validators over `tests/contracts/fixtures/mcp`, `mcp-invalid` and `mixed`. Add a fixture there for every new rule.
- The published schema `$id` and URL do not change when definitions are added.

## Zod usage

- In `packages/tat-shared`, build arrays and string maps with `boundedArray` / `boundedStringRecord`, not `z.array(element)` / `z.record(...)`. Zod records one issue per invalid entry and throws a RangeError on very large invalid input; its own fix needs a maximum size, which TAT does not impose.
- Put `recordInput()` in front of every object schema for test files. Zod 4's `z.object` accepts a Date, Set, Map or Buffer, which YAML tags such as `!!timestamp` produce.
- Pass `{ error: validationMessage }` to every parse whose errors are shown. Never call `z.config()`: the CLI shares its Zod copy with the MCP SDK.
- A result field that can be `undefined` in the CLI must be `.optional()`, including `z.unknown()`: JSON output leaves it out and Zod 4 otherwise requires the key.

## Enforcement

- Changes to parsing or schema behavior require CLI tests and contract harness updates.
- The extension may add editor-only behavior, but not a divergent parse contract.
