# Epic — MCP Testing

## Goal

Extend Tiny API Test (TAT) beyond HTTP tests to deterministic, declarative tests of MCP servers. A developer should be able to describe MCP tool discovery and invocation in the same JSON/YAML format, reuse assertions, captures and reporting, and execute from CLI, CI or VS Code without an LLM.

## Architecture and guardrails

- Preserve the existing HTTP execution path, configuration, assertions, variable precedence, suite/test filtering, skip/bail, and exit-code contract (0 pass, 1 test failure, 2 configuration/no match).
- Keep one shared schema and result contract across CLI and extension. Use the official TypeScript MCP client SDK, not an ad hoc JSON-RPC/SSE implementation. Confirm the released SDK version, supported protocol revisions, Node engine and license; pin with the existing npm lockfile.
- Separate transport/session management from test orchestration, assertions and reporting. Put the adapter in a dedicated module with a narrow, testable interface. Avoid a parallel CLI, duplicated assertion evaluator or unnecessary framework.
- Initial scope is Streamable HTTP, with `tools/list` and `tools/call`. Use explicit configured header authentication and existing variable/setup mechanisms; no OAuth browser flow, auto-discovery authentication, legacy SSE transport, stdio, resources, prompts, subscriptions, sampling, elicitation or task polling in this epic.
- One MCP session per MCP test file run; initialize once after selecting applicable tests, reuse for sequential tests, and clean up on completion, timeout, bail or exception. Never automatically reissue a tool invocation after an ambiguous network failure. Explicitly reject unsupported operations and capabilities.
- Test result data is untrusted; do not execute or follow tool-returned content. Never log credential headers, session IDs or raw configuration/setup/parser diagnostics. Retain the existing explicit response/capture reporting behavior; explain that users must not request output/capture of secrets and verify no credentials appear in artifacts by default.
- No live Kinnuvo data or real tokens in fixtures. A deterministic local server is sufficient for CI. A separate opt-in smoke test on a disposable/test tenant using read-only calls may be run only after owner approval.

## Proposed file contract (US-003)

A file is either HTTP (unchanged, no `mcp` key) or MCP (root `mcp` object). Mixed HTTP/MCP files are out of scope initially; directories may contain both. The file-level discriminator and per-test operation are validated together, in Zod and the published JSON schema.

```yaml
env:
  mcpUrl: "http://127.0.0.1:3000/mcp"
mcp:
  transport: streamable-http
  url: "{{mcpUrl}}"
suites:
  - name: MCP smoke
    tests:
      - name: Discover tools
        method: tools/list
        assert:
          - $body.tools is not null
      - name: Echo
        method: tools/call
        params:
          name: echo
          arguments:
            message: hello
        assert:
          - $body.structuredContent.message == "hello"
```

Use the existing `@nanotiny/json-expression` grammar; validate the example against real fixtures before documenting it as working. `mcp.headers` is optional and supports variable interpolation. `tools/list` returns a single page; optional `params.cursor` permits deterministic pagination via captures. `tools/call` requires a nonempty tool name and optional object arguments. MCP `$body` is the actual result object; there is no fabricated HTTP status/header. `$duration` and existing capture conventions remain applicable. An MCP tool result with `isError: true` fails by default even with no assertions; an explicit `expectError: true` means a tool-level failure is expected and assertions still apply. Protocol, transport, timeout and invalid-result errors fail regardless of this flag. Normal success with `expectError: true` fails. No automatic retry of calls.

## Delivery

1. US-001 — declare supported Node baseline and prove regression coverage.
2. US-002 — SDK/adapter lifecycle and transport tests; no public MCP syntax before it works.
3. US-003 — complete user-facing MCP CLI feature, schema and cross-package compatibility.
4. US-004 — release-readiness and examples, with manual publishing gate.

A major version (2.0.0) is proposed because raising the minimum Node version is breaking. Do not bump or publish without owner approval. Implement one story per PR and retain evidence.

## References

- [TAT agent instructions](../../AGENTS.md)
- [MCP specification](https://modelcontextprotocol.io/specification/)
- [Official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [Node.js supported releases](https://nodejs.org/en/about/previous-releases)
