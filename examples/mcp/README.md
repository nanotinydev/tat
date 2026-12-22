# MCP examples

Runnable [MCP test files](../../tat-cli/README.md#testing-mcp-servers) and a small local MCP server to run them against. Nothing here contacts another service, and no real credentials are involved. You need Node.js 22 or later and a clone of this repository.

| Path | What it shows |
|---|---|
| [`server.mjs`](server.mjs) | Local Streamable HTTP server with fixed data: `greet`, `add`, `list_orders`, `get_order`, plus an HTTP `/health` endpoint |
| [`suites/tools.tat.yml`](suites/tools.tat.yml) | YAML: `tools/list` with a second page, `tools/call`, assertions, captures, variables, an expected tool error |
| [`suites/orders.tat.json`](suites/orders.tat.json) | JSON: capture a value from a filtered list and use it in the next call |
| [`suites/health.tat.yml`](suites/health.tat.yml) | An ordinary HTTP test file in the same directory |
| [`failing/failures.tat.yml`](failing/failures.tat.yml) | Tests that fail **on purpose**, one per kind of failure |
| [`run.mjs`](run.mjs) | Runs everything above and checks the results |

## Run everything

From the repository root:

```bash
npm install
npm run examples:mcp
```

This builds the CLI, starts the server on a free port, runs every example, checks the documented results and stops the server. It ends with `MCP examples passed; example server stopped.`

## Run them yourself

Start the server in one terminal. It listens on `http://127.0.0.1:3917/mcp`, on this machine only, until you press Ctrl+C:

```bash
node examples/mcp/server.mjs
```

The server requires a bearer token. The test files contain only the placeholder `{{token}}`, so you supply the value when you run them. The demo value is `local-demo-token`; it is not a secret. In a second terminal (after `npm --prefix tat-cli run build`):

```bash
# bash
echo '{"token":"local-demo-token"}' | node tat-cli/dist/cli.js run examples/mcp/suites --variables-stdin
```

```powershell
# PowerShell
'{"token":"local-demo-token"}' | node tat-cli/dist/cli.js run examples/mcp/suites --variables-stdin
```

| Command | Expected result |
|---|---|
| `run examples/mcp/suites --variables-stdin` | 9 passed, exit code `0` |
| `run examples/mcp/failing --variables-stdin` | 4 failed, exit code `1` |
| `run examples/mcp/suites/tools.tat.yml` (no token) | configuration error, exit code `2`, no connection |
| `validate examples/mcp/suites/tools.tat.yml` | valid, with a warning that `token` is not defined |

Override other variables the same way, for example `--variables person=Grace`. To use another port, set `PORT` for the server and pass `--variables baseUrl=http://127.0.0.1:4000`.

## In VS Code

Open the repository with the server running, then run a file from Test Explorer or with the `Run All` / `Run Test` links in the editor. The extension asks for `token` (masked). Running *Second page of tools* alone also asks for `cursor`, which an earlier test normally captures: enter `orders`.

## Pointing a file at your own server

Change `baseUrl` (or `mcp.url`), the header and the tool names. Keep the token out of the file. Tools can change data: `tat` calls exactly the tools you list, once each, so use a test environment.
