# MCP client adapter

Status: internal foundation (US-002). Nothing user-facing uses it yet; the test-file syntax, runner integration and reporting are US-003.

## What it is

`tat-cli/src/mcp/` holds a small adapter, `McpClient`, that owns one MCP session over Streamable HTTP. The runner will talk to this adapter and never to the SDK directly.

| Operation | What it does |
|---|---|
| `new McpClient({ url, headers, timeoutMs, signal })` | Validates already-resolved options. No network. |
| `connect()` | Runs the MCP `initialize` handshake. Returns the negotiated protocol version, server info, capabilities and whether a session was assigned. |
| `listTools({ cursor? })` | One `tools/list` request, one page. Pagination is the caller's. |
| `callTool({ name, arguments? })` | One `tools/call` request. A result with `isError: true` is returned, not thrown. |
| `close()` | Terminates the session if one was assigned, then releases every stream and timer. |

Files: `client.ts` (session, deadlines, cleanup), `errors.ts` (error type and classification), `index.ts` (exports).

## SDK choice

| | |
|---|---|
| Package | `@modelcontextprotocol/client` **2.6.0**, pinned exactly in `tat-cli/package.json` and locked in the root `package-lock.json` |
| Licence | Apache-2.0 |
| Engines | Node `>=20` (TAT requires `>=22`) |
| Test-only | `@modelcontextprotocol/server` 2.6.0 (devDependency, used by the local fixture server) |
| Checked | npm registry, 2026-12-22 |

The official TypeScript SDK has two published lines:

- **v2**, split into `@modelcontextprotocol/client` / `server` / `core`. Its README calls it the stable release line. This is what TAT uses.
- **v1**, the single `@modelcontextprotocol/sdk` package (1.32.3, MIT). It bundles the server stack, so a client-only consumer also installs `express`, `hono`, `cors` and others.

v2 was chosen because the CLI only needs a client, and the client package's dependency set is much smaller.

### What the dependency adds to an install

14 packages: `@modelcontextprotocol/client`, `@modelcontextprotocol/core`, `@opentelemetry/api` (Apache-2.0), and MIT-licensed `zod` 4, `jose`, `eventsource`, `eventsource-parser`, `pkce-challenge`, `cross-spawn` and its four small dependencies.

- The SDK and TAT both use `zod` 4 (TAT requires 4.6.7 or later), so npm installs one shared copy. The adapter does not pass zod schemas across that boundary, and TAT must not call `z.config()`: that would change the SDK's validation too.
- `jose`, `pkce-challenge` and `cross-spawn` serve OAuth and stdio, which TAT does not use. They come with the client package and cannot be left out.
- tsup leaves `dependencies` external, so the SDK is resolved from `node_modules` at run time, not bundled. `npm run smoke:packaged-cli` installs the packed tarball and imports every declared runtime dependency from the installed CLI's location.
- `dist/cli.js` does not import the adapter until US-003 wires it in, so today the dependency is installed but unused at run time.

### Protocol versions

Read from the installed SDK (`SUPPORTED_PROTOCOL_VERSIONS`, `LATEST_PROTOCOL_VERSION`):

- Handshake versions the client accepts: `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`, `2024-10-07`. It offers `2025-11-25` in `initialize`.
- The SDK also implements the `2026-07-28` revision, which replaces `initialize` and sessions with a `server/discover` probe. That is opt-in (`versionNegotiation`), and the adapter leaves it off.

So the adapter uses the `initialize` handshake only. A server that speaks only `2026-07-28` is not supported yet; turning negotiation on is a separate decision with its own tests.

## Behaviour the adapter guarantees

Each of these is covered by a test against a real local server (`tat-cli/tests/mcp/`).

**Deadlines.** Initialization and every request have a finite deadline: 30 seconds unless configured, per session or per call. When it elapses the call rejects immediately and the HTTP exchange is aborted, including a response that opened and then stalled.

**Cancellation.** A per-call `signal`, the session `signal`, and `close()` all release an in-flight call at once.

**No replay.** `listTools` and `callTool` send exactly one request each. The adapter never retries. Stream reconnection in the transport is disabled (`maxRetries: 0`), so a dropped response stream is reported as a failure instead of being resumed. A call whose connection drops after it was sent is reported as `transport`: it may or may not have run, and deciding what to do is the caller's job.

**Session reuse.** When the server assigns an `Mcp-Session-Id`, the SDK transport sends it, and the negotiated `MCP-Protocol-Version`, on every later request. The session ID is never exposed by the adapter.

**Headers.** Configured headers are sent on the initialize request and every later request, including the session termination `DELETE`. Headers the transport owns (`Accept`, `Content-Type`, `Last-Event-ID`, `Mcp-Session-Id`, `MCP-Protocol-Version`) are rejected up front, because the transport would silently override them.

**TLS.** The adapter uses the runtime's `fetch` as is. It has no insecure option, passes no custom dispatcher, and does not touch `NODE_TLS_REJECT_UNAUTHORIZED`. The HTTP runner's localhost and `--insecure` exemptions are deliberately not reused here.

**Redirects.** The SDK default applies: a redirect is followed only within the same origin, so credentials in headers are not sent elsewhere.

**Cleanup.** `close()` is idempotent and never throws. It sends the session termination request when a session exists, accepts a refusal, and gives up after 5 seconds (or the session timeout if shorter). Whatever is still open is then aborted. A failed `connect()` tears the session down before it rejects.

**Capabilities.** Tool operations are refused with `missing_capability`, without sending anything, when the server did not advertise `tools`.

**Quiet.** The SDK's diagnostic logger is replaced with an empty one, so nothing is written to the console.

## Errors

The adapter throws only `McpAdapterError`. Callers branch on `category`:

| Category | Meaning |
|---|---|
| `invalid_options` | Unusable URL, headers, timeout or call parameters |
| `not_connected` | Used before `connect()` or after `close()` |
| `timeout` | The deadline elapsed |
| `cancelled` | A signal fired or `close()` interrupted the call |
| `unreachable` | No connection could be made (refused, DNS, TLS) |
| `unauthorized` | HTTP 401 or 403 |
| `http_error` | Another failing HTTP status |
| `unsupported_protocol` | No protocol version in common |
| `missing_capability` | Server does not advertise `tools` |
| `invalid_response` | Not a valid MCP message or result |
| `protocol_error` | The server answered with a JSON-RPC error |
| `transport` | The connection was lost after it was established |

Messages are built from fixed wording plus the operation and, where present, `httpStatus`, `rpcCode`, `networkCode` (for example `ECONNREFUSED`) and `timeoutMs`. They never contain SDK error text, response bodies, header names or values, session IDs or the endpoint URL. The SDK error is not attached as `cause`, because its message can quote all of those.

This means the text of a JSON-RPC error from the server is dropped. If US-003 wants to show it, that has to be an explicit, reviewed decision, since it is server-controlled text.

## How it sits on the SDK

- `Client` and `StreamableHTTPClientTransport` do the handshake, session headers, JSON and SSE response handling, and result-shape validation.
- Requests go through `client.request({ method: 'tools/list' | 'tools/call', ... })` instead of the `listTools()` / `callTool()` helpers. In SDK 2.6.0 `listTools()` without a cursor walks and caches every page, and `callTool()` adds validation and, in some protocol modes, a refresh-and-resend step; the adapter needs exactly one request per operation.
- A custom `fetch` is passed to the transport only to attach abort signals. In the handshake era the SDK answers a timeout by sending a cancellation notification and leaves the stalled response open; the adapter's signal closes it.
- The transport is subclassed in one place, to pass the transport's own `onRequestStreamEnd` option on each send. The SDK's protocol layer does not expose that option per request, and without it a dropped SSE response is only noticed at the deadline.
- One classification reads SDK wording: SDK 2.6.0 reports a server that picks an unsupported protocol version with a plain `Error`. The text is matched, never copied, and a test against the real SDK pins it.

These points depend on SDK internals, which is why the version is pinned exactly. Re-run `tat-cli/tests/mcp/` before changing it.

## Not covered

- stdio, the legacy HTTP+SSE transport, OAuth, resources, prompts, subscriptions, sampling, elicitation, tasks.
- The `2026-07-28` protocol revision (see above).
- A real certificate failure is not exercised end to end: generating a test certificate needs a tool outside Node. The tests check that no TLS setting is changed and that a certificate error code is classified as `unreachable`.
- Interoperability is proven against the official server SDK's Streamable HTTP transport only, in JSON and SSE response modes, stateless and stateful. Other servers may behave differently.
- After a call times out, the session stays usable. Whether the runner should keep using it is for US-003.

## References

- [MCP specification](https://modelcontextprotocol.io/specification/)
- [Official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [SDK v2 documentation](https://ts.sdk.modelcontextprotocol.io/v2/) and [client guide](https://ts.sdk.modelcontextprotocol.io/v2/clients/connect)
- [`@modelcontextprotocol/client` on npm](https://www.npmjs.com/package/@modelcontextprotocol/client)
- [MCP Testing epic](../../stories/epics/mcp-testing.md)
