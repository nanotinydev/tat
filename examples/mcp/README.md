# MCP examples

Runnable [MCP test files](../../tat-cli/README.md#testing-mcp-servers) and a small local MCP server to run them against. Nothing here contacts another service, and no real credentials are involved. You need Node.js 22 or later and a clone of this repository.

| Path | What it shows |
|---|---|
| [`server.mjs`](server.mjs) | Local Streamable HTTP server: read-only tools (`greet`, `add`, `list_orders`, `get_order`), task tools that change in-memory data (`create_task`, `get_task`, `update_task`, `delete_task`), and an HTTP `/health` endpoint |
| [`suites/tools.tat.yml`](suites/tools.tat.yml) | YAML: `tools/list` with a second page, `tools/call`, assertions, captures, variables, an expected tool error |
| [`suites/orders.tat.json`](suites/orders.tat.json) | JSON: capture a value from a filtered list and use it in the next call |
| [`suites/tasks.tat.yml`](suites/tasks.tat.yml) | A stateful workflow: create, read, update, read, delete, then expect "task not found" |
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
| `run examples/mcp/suites --variables-stdin` | 15 passed, exit code `0`; the same on every repeat |
| `run examples/mcp/failing --variables-stdin` | 4 failed, exit code `1` |
| `run examples/mcp/suites/tools.tat.yml` (no token) | configuration error, exit code `2`, no connection |
| `validate examples/mcp/suites/tools.tat.yml` | valid, with a warning that `token` is not defined |

Override other variables the same way, for example `--variables person=Grace`. To use another port, set `PORT` for the server and pass `--variables baseUrl=http://127.0.0.1:4000`.

## Tests that change data

`tasks.tat.yml` works on one task from start to finish. Its tests run in order: the first captures the ID the server generated, and the others use it. It reads the task again after the update, because the update's own reply does not prove that anything was stored.

When you write a file like this for your own server:

- **Use a test environment.** The tools really run.
- **Create your own data.** Use the ID the server returns instead of a fixed record, so that repeated or parallel runs do not collide.
- **Clean up in the file.** `tat` has no teardown step and never rolls back. Delete what you created as the last step.
- **Expect leftovers after a failure.** A create that timed out may still have happened, and `tat` does not retry it. With `--bail`, a failure also skips the delete. Without it, later steps still run, including the delete.
- **Run the whole file or suite.** A later step on its own needs the ID of an existing task.

The example server keeps tasks in memory, separately for each running server, and loses them when it stops.

## In VS Code

Open the repository with the server running, then run a file from Test Explorer or with the `Run All` / `Run Test` links in the editor. The extension asks for `token` (masked). Running *Second page of tools* alone also asks for `cursor`, which an earlier test normally captures: enter `orders`.

## Pointing a file at your own server

Change `baseUrl` (or `mcp.url`), the header and the tool names. Keep the token out of the file. `tat` calls exactly the tools you list, once each. If any of them changes data, read [Tests that change data](#tests-that-change-data) first.
