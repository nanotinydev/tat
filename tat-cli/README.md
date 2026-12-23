# tat — Tiny API Test

A JSON/YAML-driven API testing CLI. Write your tests in JSON or YAML, run them with `tat`. It tests HTTP APIs and, with the same assertions and captures, [MCP servers](#testing-mcp-servers).

Assertions and captures are powered by [`@nanotiny/json-expression`](https://www.npmjs.com/package/@nanotiny/json-expression).


---

## Requirements

Node.js 22 or later. Node.js 24 is the version used to develop, build and publish `tat`; CI also runs on Node.js 22 and 26. Node.js 18 and 20 are no longer supported — stay on `@nanotiny/tiny-api-test` 1.x if you cannot upgrade yet.

## Installation

```bash
npm install -g @nanotiny/tiny-api-test
```

This exposes the CLI command `tat`.

Or run without installing:

```bash
npx @nanotiny/tiny-api-test run tests.tat.json
```

There is also a VS Code extension for `tat` if you want Test Explorer, CodeLens, and editor integration:

```bash
code --install-extension nanotiny.tat-test-runner
```

To install the public `tat-create` skill:

```bash
npx skills add https://github.com/nanotinydev/tat-skills
```

### What is the `tat-create` skill?

An agent skill is an add-on for an AI coding assistant. It gives the assistant a focused workflow for a specific task instead of relying on a generic prompt.

The `tat-create` skill helps the AI generate `tat` test files for you. Instead of writing `.tat.json` or `.tat.yml` files by hand, you can give the AI an API specification such as:

- an OpenAPI or Swagger file
- endpoint definitions
- request and response examples
- authentication details and expected status codes

Then ask the AI to create a `tat` test file from that specification. The AI can turn the API details into suites, requests, assertions, captures, and authentication flows.

This is especially useful when your API needs a token or login step. The AI can generate a `setup` hook to fetch auth data first, then reuse the returned values in later requests.

Example prompt:

```text
Use tat-create to generate a tat test file from this API specification.
Include login, get user profile, and create order flows.
Use YAML format and add assertions for status codes and key response fields.
If authentication is required, create a setup hook and reuse the token in the test requests.
```

---

## Quick Start

Create a test file in JSON (`tests.tat.json`) or YAML (`tests.tat.yml`):

> **Naming convention:** Use `.tat.json`, `.tat.yml`, or `.tat.yaml` as the file extension (e.g. `users.tat.json`, `smoke.tat.yml`). This makes it easy to identify tat test files at a glance and enables automatic discovery when running a directory.

**JSON:**

```json
{
  "$schema": "https://unpkg.com/@nanotiny/tiny-api-test@1.0.5/schema.json",
  "env": {
    "baseUrl": "https://api.example.com"
  },
  "suites": [
    {
      "name": "User API",
      "tags": ["smoke"],
      "tests": [
        {
          "name": "Get user",
          "method": "GET",
          "url": "{{baseUrl}}/users/1",
          "assert": [
            "$status == 200",
            "name is not null"
          ]
        }
      ]
    }
  ]
}
```

**YAML:**

```yaml
env:
  baseUrl: https://api.example.com

suites:
  - name: User API
    tags: [smoke]
    tests:
      - name: Get user
        method: GET
        url: "{{baseUrl}}/users/1"
        assert:
          - "$status == 200"
          - "name is not null"
```

Run it:

```bash
tat run tests.tat.json
# or
tat run tests.tat.yml
```

Or with `npx`:

```bash
npx @nanotiny/tiny-api-test run tests.tat.json
```

Output:

```
User API [smoke]
  ✔ Get user (142ms)

Results: 1 passed (142ms)
```

---

## Test File Schema

### Top-level structure

**JSON:**

```json
{
  "$schema": "...",
  "env": { ... } | "./path/to/env.json",
  "setup": "node scripts/get-token.js",
  "suites": [ ... ]
}
```

**YAML:**

```yaml
env:
  baseUrl: https://api.example.com
setup: node scripts/get-token.js
suites:
  - ...
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `$schema` | `string` | No | JSON schema URL for editor autocomplete |
| `env` | `object` or `string` | No | Environment variables — inline object or path to a JSON file |
| `setup` | `string` | No | Shell command run before tests. Its JSON stdout is merged into env (see [Authentication](#authentication)) |
| `timeout` | `number` | No | Default request timeout in milliseconds for all tests. Per-test `timeout` overrides this. |
| `suites` | `Suite[]` | Yes | List of test suites |

Unknown keys on a suite or test (for example a misspelled `asserts`) fail validation. Unknown top-level keys are allowed with a warning, so you can keep YAML anchors in a helper key. Keys starting with `x-` are allowed anywhere a suite, test or top-level key is, with no warning:

```yaml
x-auth: &auth
  Authorization: "Bearer {{token}}"

suites:
  - name: Users
    tests:
      - name: Get me
        method: GET
        url: "{{baseUrl}}/me"
        headers: *auth
        assert:
          - $status == 200
```

---

### Suite

**JSON:**

```json
{
  "name": "User API",
  "tags": ["smoke", "users"],
  "tests": [ ... ]
}
```

**YAML:**

```yaml
- name: User API
  tags: [smoke, users]
  tests:
    - ...
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | `string` | Yes | Suite name |
| `tags` | `string[]` | No | Tags used to filter suites via `--tag` |
| `skip` | `boolean` | No | Skip all tests in this suite |
| `tests` | `Test[]` | Yes | List of tests |

---

### Test

**JSON:**

```json
{
  "name": "Create user",
  "method": "POST",
  "url": "{{baseUrl}}/users",
  "headers": {
    "Authorization": "Bearer {{token}}"
  },
  "body": {
    "name": "Alice"
  },
  "assert": [
    "$status == 201",
    "name == 'Alice'",
    "id is not null"
  ],
  "capture": {
    "userId": "id"
  }
}
```

**YAML:**

```yaml
- name: Create user
  method: POST
  url: "{{baseUrl}}/users"
  headers:
    Authorization: "Bearer {{token}}"
  body:
    name: Alice
  assert:
    - "$status == 201"
    - "name == 'Alice'"
    - "id is not null"
  capture:
    userId: id
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | `string` | Yes | Test name |
| `method` | `string` | Yes | HTTP method: `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` |
| `url` | `string` | Yes | Request URL. Supports `{{variable}}` interpolation |
| `headers` | `object` | No | HTTP headers as key-value pairs. Supports `{{variable}}` interpolation |
| `body` | `any` | No | Request body. Objects are sent as JSON with `Content-Type: application/json` |
| `assert` | `string[]` | No | List of assertion expressions (see [Assertions](#assertions)) |
| `capture` | `object` | No | Extract values from the response to use in later tests (see [Capture & Chain](#capture--chain)) |
| `skip` | `boolean` | No | Skip this test without failing the run |
| `timeout` | `number` | No | Request timeout in milliseconds for this test. Overrides the file-level `timeout` and `--timeout` flag. |
| `response` | `true` or `object` | No | Include response status, body, and/or headers in the test output. |

---

## Environment Variables

Define variables to reuse across tests with `{{variable}}` syntax.

**Inline (JSON):**

```json
{
  "env": {
    "baseUrl": "https://api.example.com",
    "token": "abc123"
  }
}
```

**Inline (YAML):**

```yaml
env:
  baseUrl: https://api.example.com
  token: abc123
```

**External file (JSON):**

```json
{
  "env": "./env.local.json"
}
```

**External file (YAML):**

```yaml
env: ./env.local.json
```

`env.local.json`:
```json
{
  "baseUrl": "https://api.example.com",
  "token": "abc123"
}
```

Variables are interpolated in `url`, `headers`, and `body` fields.

You can also inject manual values at run time with repeatable `--variables` flags:

```bash
tat run tests.tat.yml --suite "Workspace flow" --test "Create project" --variables workspaceId=ws-123
tat run tests.tat.yml --variables baseUrl=https://api.example.com --variables userId=42
```

---

## Undefined Variable Warnings

Before making any HTTP requests, `tat` scans all test fields for `{{variable}}` references and warns about any that are not defined in `env` or produced by a `capture` in a preceding test. This catches typos and missing config early.

```
  [warn] test "Create user": variable "{{token}}" is not defined
```

Warnings do not stop the run. Use `tat validate` to check for them without executing tests.

When you run a single test with `--suite` and `--test`, `tat` keeps that run isolated and does not execute earlier capture-producing tests. If the selected test depends on a missing variable, `tat` fails before making any HTTP call and tells you to either run the suite or pass the value explicitly with `--variables`.

---

## Assertions

Each item in `assert` is an expression string evaluated against the **response context** using `@nanotiny/json-expression`'s `evaluate()` function.

### Response Context

When a response is received, `tat` builds a context object that your assertions run against:

```
Response body: { "id": 1, "name": "Alice" }
Response status: 200
Response headers: { "content-type": "application/json" }
```

Becomes:

```json
{
  "$status": 200,
  "$headers": { "content-type": "application/json" },
  "$body": { "id": 1, "name": "Alice" },
  "$duration": 142,
  "id": 1,
  "name": "Alice"
}
```

- Body fields are spread at the root for ergonomic access (`name == 'Alice'`)
- `$status`, `$headers`, `$body` are always available as special fields
- `$duration` is the HTTP request duration in milliseconds
- When the response body is an **array**, use `$body` to access it (no spreading)

### Assertion Syntax

**Status code:**

JSON: `"assert": ["$status == 200"]`

YAML: `assert: ["$status == 200"]`

**Body field equality:**

JSON: `"assert": ["name == 'Alice'"]`

YAML: `assert: ["name == 'Alice'"]`

**Null checks:**

```json
"assert": [
  "id is not null",
  "deletedAt is null"
]
```

```yaml
assert:
  - "id is not null"
  - "deletedAt is null"
```

**Numeric comparison:**

JSON: `"assert": ["age >= 18"]`

YAML: `assert: ["age >= 18"]`

**String operations:**

```json
"assert": [
  "$headers.content-type contains 'json'",
  "name startswith 'Ali'"
]
```

```yaml
assert:
  - "$headers.content-type contains 'json'"
  - "name startswith 'Ali'"
```

**Multiple assertions (all must pass):**

```json
"assert": [
  "$status == 201",
  "id is not null",
  "name == 'Alice'",
  "role == 'admin'"
]
```

```yaml
assert:
  - "$status == 201"
  - "id is not null"
  - "name == 'Alice'"
  - "role == 'admin'"
```

**Array body:**

When the response body is an array (e.g. `GET /users`), access it via `$body`:

```json
"assert": [
  "$status == 200",
  "$body.name | name == 'Alice' is not null"
]
```

```yaml
assert:
  - "$status == 200"
  - "$body.name | name == 'Alice' is not null"
```

### Full Operator Reference

| Operator | Example | Description |
|----------|---------|-------------|
| `==` | `status == 'active'` | Equals |
| `!=` | `status != 'inactive'` | Not equals |
| `>` | `age > 18` | Greater than |
| `<` | `age < 100` | Less than |
| `>=` | `score >= 90` | Greater than or equal |
| `<=` | `score <= 100` | Less than or equal |
| `is null` | `deletedAt is null` | Value is null or missing |
| `is not null` | `id is not null` | Value exists and is not null |
| `contains` | `bio contains 'engineer'` | String contains substring |
| `startswith` | `name startswith 'Ali'` | String starts with |
| `endswith` | `email endswith '.com'` | String ends with |
| `like` | `name like 'Ali*'` | Wildcard match |
| `in` | `role in 'admin,user'` | Value is in comma-separated list |
| `not in` | `role not in 'banned,guest'` | Value is not in list |
| `between` | `age between 18 and 65` | Value is in range |
| `&&` | `status == 'ok' && code == 0` | Logical AND |
| `\|\|` | `role == 'admin' \|\| role == 'user'` | Logical OR |

---

## Capture & Chain

Use `capture` to extract values from a response and reuse them in subsequent tests.

**JSON:**

```json
{
  "tests": [
    {
      "name": "Create user",
      "method": "POST",
      "url": "{{baseUrl}}/users",
      "body": { "name": "Alice" },
      "assert": ["$status == 201"],
      "capture": {
        "userId": "id"
      }
    },
    {
      "name": "Get the created user",
      "method": "GET",
      "url": "{{baseUrl}}/users/{{userId}}",
      "assert": [
        "$status == 200",
        "name == 'Alice'"
      ]
    },
    {
      "name": "Delete the created user",
      "method": "DELETE",
      "url": "{{baseUrl}}/users/{{userId}}",
      "assert": ["$status == 204"]
    }
  ]
}
```

**YAML:**

```yaml
tests:
  - name: Create user
    method: POST
    url: "{{baseUrl}}/users"
    body:
      name: Alice
    assert:
      - "$status == 201"
    capture:
      userId: id

  - name: Get the created user
    method: GET
    url: "{{baseUrl}}/users/{{userId}}"
    assert:
      - "$status == 200"
      - "name == 'Alice'"

  - name: Delete the created user
    method: DELETE
    url: "{{baseUrl}}/users/{{userId}}"
    assert:
      - "$status == 204"
```

- `capture` keys (`userId`) become available as `{{userId}}` in all following tests within the run
- Capture paths use the same `@nanotiny/json-expression` query syntax as assertions (e.g. `"id"`, `"data.token"`)
- Captures carry forward across suites

### Advanced Capture with Expressions

Capture values support the full [`@nanotiny/json-expression`](https://www.npmjs.com/package/@nanotiny/json-expression) query syntax — the same engine used for assertions. This means you can use filters, `$index`, nested paths, and more.

**Filter by field value:**

JSON: `"capture": { "companyName": "companies.name | id == 'c2'" }`

YAML: `capture: { companyName: "companies.name | id == 'c2'" }`

Captures the `name` from the `companies` array where `id == 'c2'`.

**Capture by array index (`$index`):**

JSON: `"capture": { "thirdCompanyId": "companies.id | $index == 2" }`

YAML: `capture: { thirdCompanyId: "companies.id | $index == 2" }`

Captures the `id` at index 2 (zero-based).

**Filter an array that is nested under another field:**

When the array is not at the top level of the response, name it in the filter. Without the name the filter does not apply, and you get the first item with no error:

```yaml
capture:
  orderId: "data.orders.id | orders.status == 'pending'"   # correct
  second: "data.orders.id | orders.$index == 1"            # correct
  wrong: "data.orders.id | status == 'pending'"            # always the first order
```

**Nested path capture:**

```json
"capture": {
  "pikachuType": "types.type.name",
  "hpStat": "stats.base_stat | $index == 0"
}
```

```yaml
capture:
  pikachuType: types.type.name
  hpStat: "stats.base_stat | $index == 0"
```

Captures the first `type.name` from nested objects, and `base_stat` at a specific index.

**Complete example — capture from an array response and reuse in a later request:**

**JSON:**

```json
{
  "tests": [
    {
      "name": "Get slideshow data",
      "method": "GET",
      "url": "{{baseUrl}}/json",
      "assert": ["$status == 200"],
      "capture": {
        "author": "slideshow.author",
        "firstSlide": "slideshow.slides.title | slides.$index == 0"
      }
    },
    {
      "name": "Use captured values in next request",
      "method": "GET",
      "url": "{{baseUrl}}/get?author={{author}}&title={{firstSlide}}",
      "assert": [
        "$status == 200",
        "args.author is not null"
      ]
    }
  ]
}
```

**YAML:**

```yaml
tests:
  - name: Get slideshow data
    method: GET
    url: "{{baseUrl}}/json"
    assert:
      - "$status == 200"
    capture:
      author: slideshow.author
      firstSlide: "slideshow.slides.title | slides.$index == 0"

  - name: Use captured values in next request
    method: GET
    url: "{{baseUrl}}/get?author={{author}}&title={{firstSlide}}"
    assert:
      - "$status == 200"
      - "args.author is not null"
```

See the [full operator and syntax reference](https://www.npmjs.com/package/@nanotiny/json-expression) for all supported query expressions.

---

## Skipping Tests

Add `"skip": true` to a test or suite to exclude it from a run without removing it from the file. Skipped tests are shown in the output with a `⊘` symbol and counted separately in the summary.

**Skip a single test:**

**JSON:**

```json
{
  "name": "Flaky test",
  "skip": true,
  "method": "GET",
  "url": "{{baseUrl}}/flaky",
  "assert": ["$status == 200"]
}
```

**YAML:**

```yaml
- name: Flaky test
  skip: true
  method: GET
  url: "{{baseUrl}}/flaky"
  assert:
    - "$status == 200"
```

**Skip an entire suite:**

**JSON:**

```json
{
  "name": "Legacy API",
  "skip": true,
  "tests": [...]
}
```

**YAML:**

```yaml
- name: Legacy API
  skip: true
  tests:
    - ...
```

Console output for a skipped test:
```
My Suite
  ✔ Working test (88ms)
  ⊘ Flaky test (skipped)

Results: 1 passed, 1 skipped (90ms)
```

Skipped tests do not count as failures and do not affect the exit code.

---

## Request Timeout

Set a timeout to fail a test if the server does not respond within the given number of milliseconds.

**Per-test timeout:**

**JSON:**

```json
{
  "name": "Must respond fast",
  "method": "GET",
  "url": "{{baseUrl}}/health",
  "timeout": 2000,
  "assert": ["$status == 200"]
}
```

**YAML:**

```yaml
- name: Must respond fast
  method: GET
  url: "{{baseUrl}}/health"
  timeout: 2000
  assert:
    - "$status == 200"
```

**File-level default (applies to all tests that don't define their own):**

**JSON:**

```json
{
  "timeout": 5000,
  "suites": [...]
}
```

**YAML:**

```yaml
timeout: 5000
suites:
  - ...
```

**Priority:** per-test `timeout` > `--timeout` CLI flag > file-level `timeout` > no timeout.

A timed-out test fails with the error: `Request timed out after Nms`.

---

## Response Time Assertions

The `$duration` field in the assertion context holds the HTTP request duration in milliseconds. Use it to assert on response time:

```json
"assert": [
  "$status == 200",
  "$duration < 500"
]
```

```yaml
assert:
  - "$status == 200"
  - "$duration < 500"
```

`$duration` measures the time from sending the request to receiving the full response body. It does not include test setup or assertion evaluation time.

---

## Response Output

Use the `response` field on a test to include the response status, body, and/or headers in the test output. This is useful for debugging or inspecting API responses without adding assertions.

- `response: true` — include both body and headers
- `response: { status: true }` — include only the response status code
- `response: { body: true }` — include only the response body
- `response: { headers: true }` — include only the response headers

`response: { header: true }` is also accepted as a backwards-compatible alias.

**JSON:**

```json
{
  "name": "Inspect response",
  "method": "GET",
  "url": "{{baseUrl}}/users/1",
  "response": true,
  "assert": ["$status == 200"]
}
```

```json
{
  "name": "Inspect status only",
  "method": "GET",
  "url": "{{baseUrl}}/users/1",
  "response": { "status": true },
  "assert": ["$status == 200"]
}
```

```json
{
  "name": "Inspect body only",
  "method": "GET",
  "url": "{{baseUrl}}/users/1",
  "response": { "body": true },
  "assert": ["$status == 200"]
}
```

```json
{
  "name": "Inspect headers only",
  "method": "GET",
  "url": "{{baseUrl}}/users/1",
  "response": { "headers": true },
  "assert": ["$status == 200"]
}
```

**YAML:**

```yaml
- name: Inspect response
  method: GET
  url: "{{baseUrl}}/users/1"
  response: true
  assert:
    - "$status == 200"
```

```yaml
- name: Inspect status only
  method: GET
  url: "{{baseUrl}}/users/1"
  response:
    status: true
  assert:
    - "$status == 200"
```

```yaml
- name: Inspect body only
  method: GET
  url: "{{baseUrl}}/users/1"
  response:
    body: true
  assert:
    - "$status == 200"
```

```yaml
- name: Inspect headers only
  method: GET
  url: "{{baseUrl}}/users/1"
  response:
    headers: true
  assert:
    - "$status == 200"
```

---

## Testing MCP Servers

`tat` can also test a [Model Context Protocol](https://modelcontextprotocol.io) server: list its tools, call them, and assert on the results. There is no LLM involved. Each test performs exactly one MCP operation, so runs are repeatable in local development and CI.

A test file is an **MCP test file** when it has a root `mcp` object. Every test in it talks to that MCP server. A file without `mcp` is an HTTP test file and works exactly as before. One file cannot mix the two, but one directory can hold both kinds and `tat run ./tests/` runs each in its own mode.

```yaml
# mcp.tat.yml
env:
  mcpUrl: http://localhost:3000/mcp

mcp:
  transport: streamable-http        # optional; the only supported transport
  url: "{{mcpUrl}}"
  headers:
    Authorization: "Bearer {{token}}"

suites:
  - name: Tools
    tags: [smoke]
    tests:
      - name: Lists tools
        method: tools/list
        assert:
          - "tools is not null"
          - "tools.name == 'echo'"          # name of the first tool
        capture:
          cursor: nextCursor

      - name: Next page
        method: tools/list
        params:
          cursor: "{{cursor}}"

      - name: Echo
        method: tools/call
        params:
          name: echo
          arguments:
            message: "{{greeting}}"
        assert:
          - "structuredContent.message == 'hello'"
          - "$duration < 2000"
        capture:
          echoed: structuredContent.message
        response: true

      - name: Rejects an empty message
        method: tools/call
        expectError: true
        params:
          name: echo
          arguments: {}
        assert:
          - "content.text contains 'message'"
```

Keep the token in an environment variable (here `MCP_TOKEN`) and send it through stdin, so that it never appears in the process arguments, where other local processes could read it:

```bash
# Bash (MCP_TOKEN must be exported)
node -p 'JSON.stringify({ token: process.env.MCP_TOKEN })' | tat run mcp.tat.yml --variables-stdin --variables greeting=hello
```

```powershell
# PowerShell
@{ token = $env:MCP_TOKEN } | ConvertTo-Json -Compress | tat run mcp.tat.yml --variables-stdin --variables greeting=hello
```

### The `mcp` object

| Field | Required | Description |
|-------|----------|-------------|
| `url` | Yes | The server's Streamable HTTP endpoint (`http://` or `https://`, without embedded credentials). |
| `transport` | No | `streamable-http` (the default). stdio and the legacy HTTP+SSE transport are not supported. |
| `headers` | No | Headers sent on every request to the server, for example `Authorization`. |

`url` and `headers` support `{{variable}}` interpolation from `env`, `setup`, `--env-cmd` and `--variables`. They are resolved **once**, before the first test, and never from captures: a value captured during the run cannot change the credentials of a session that is already open. If one of their variables is undefined, the file is a configuration error (exit code `2`) and no connection is made.

### MCP tests

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Test name. |
| `method` | Yes | `tools/list` or `tools/call`. |
| `params` | For `tools/call` | `tools/list`: optional `cursor`. `tools/call`: `name` (required, non-empty) and optional `arguments` (an object). Supports `{{variable}}` interpolation, including captures. |
| `expectError` | No | `tools/call` only. See [Tool errors](#tool-errors). |
| `assert`, `capture`, `skip`, `timeout` | No | Same meaning as in HTTP tests. |
| `response` | No | `true` (or `{ body: true }`) includes the MCP result in the output. |

HTTP fields (`url`, `headers`, `body`, HTTP methods, and the `status` / `headers` response selectors) are rejected in an MCP test, and MCP fields are rejected in an HTTP test. Unknown keys fail validation as usual; `x-` keys are allowed.

`tools/list` fetches **one page** per test. To read the next page, capture `nextCursor` and pass it as `params.cursor` in a later test.

### Assertions and captures

The **raw MCP result** is the body. `$body` is the whole result, its fields are also available at the root, and `$duration` is the time the operation took in milliseconds. There is no `$status` and no `$headers`: an MCP result has neither.

| Operation | Result fields you can assert on |
|-----------|---------------------------------|
| `tools/list` | `tools` (each with `name`, `description`, `inputSchema`, ...), `nextCursor` |
| `tools/call` | `content` (for example `content.type`, `content.text`), `structuredContent`, `isError` |

Assertions and captures use the same expression engine as HTTP tests. A path through an array resolves to the first match, so `tools.name` is the first tool's name and `content.text` is the first content block's text. To pick a specific array item, capture it with a filter and use it in a later test:

```yaml
capture:
  echoDescription: "tools.description | name == 'echo'"
  secondTool: "tools.name | $index == 1"
```

Tool results are usually nested under `structuredContent`, so name the array in the filter: `structuredContent.orders.id | orders.status == 'pending'`. Without the name you silently get the first item; see [Advanced Capture](#advanced-capture-with-expressions).

A tool that returns no `structuredContent` often puts JSON inside `content.text`. That is a string: you can check it with `contains`, but you cannot read fields inside it.

### Tool errors

A tool reports its own failures with `isError: true` in an otherwise successful result.

| Situation | Outcome |
|-----------|---------|
| Tool result with `isError: true` | **Fails**, even when the test has no assertions. |
| Same, with `expectError: true` | The tool error is the expected outcome. Assertions still run and decide pass or fail. |
| Normal result with `expectError: true` | **Fails**: an error was expected. |
| Protocol error (for example an unknown tool), HTTP error, unreachable server, timeout, invalid response | **Always fails**, with or without `expectError`. |

### One session per file

- `tat` connects and initializes **once** per file run, the first time a test actually runs, reuses that session for every test, and closes it when the file finishes, fails, or stops on `--bail`.
- If nothing will run (every selected test is skipped, or filters match nothing), `tat` does not connect at all. `tat validate` never connects.
- If initialization fails, every remaining test in the file fails with that error. `tat` does not reconnect.
- `tat` **never retries** an operation. A tool call may change server state, so a call that timed out or lost its connection is reported as failed and is not sent again.

### Tests that change data

Tests in a file run in order, so one file can cover a whole workflow: create something, capture its ID, read it back, update it, read it again, delete it, and check that it is gone.

```yaml
- name: Create a task
  method: tools/call
  params:
    name: create_task
    arguments: { title: Write the docs }
  capture:
    taskId: structuredContent.task.id

# ... read, update, read again, delete ...

- name: Deleted task is not found
  method: tools/call
  expectError: true
  params:
    name: get_task
    arguments: { id: "{{taskId}}" }
  assert:
    - "content.text == 'task not found'"   # the right error, not just any error
```

- Read the data back after a write. The reply to an update does not prove that it was stored.
- `tat` does not retry, roll back or clean up. If a run stops early (for example with `--bail`), or a write times out after the server applied it, the data stays there.
- Run such files only against a test environment, and work on data the file created itself.

The complete file is [`tasks.tat.yml`](https://github.com/nanotinydev/tat/blob/main/examples/mcp/suites/tasks.tat.yml).

### Timeouts

The precedence is the same as for HTTP tests: per-test `timeout`, then `--timeout`, then the file-level `timeout`. When none is set, MCP operations use a default of **30000 ms**. The file-level value (or `--timeout`) also bounds initialization.

### Output and exit codes

`--output console`, `json` and `junit` work as they do for HTTP tests, and the JSON shape is unchanged. The MCP result is included only when a test sets `response`, as `responseBody`; `responseStatus` and `responseHeaders` are never present for MCP tests.

Exit codes are unchanged: `0` when everything passes, `1` when a test fails (assertion, tool error, protocol/transport error or timeout), `2` for configuration errors (invalid file, undefined `mcp` variables, an unusable `mcp.url`, missing variables for `--test`).

### Security notes

- Header values, the endpoint URL, session IDs and server error text are never printed in errors or reports. Keep tokens out of test files: pass them with `--variables-stdin`, an env file, `setup` or `--env-cmd`. `--variables token=...` also works, but other local processes can read a command line, so use `--variables-stdin` for secrets, as in the [example above](#testing-mcp-servers).
- A tool result is data. `tat` never executes or follows anything a tool returns. A result body appears in output only when the test asks for it with `response`; captured values are shown in output, so do not capture secrets.
- `--insecure` turns off TLS certificate verification for the whole run, MCP connections included. The automatic exemption for `localhost` certificates applies to HTTP test files only.

### Troubleshooting

| What you see | What to check |
|--------------|---------------|
| Exit code `2` naming an undefined variable | A variable in `mcp.url` or `mcp.headers` has no value. Define it in `env`, or pass it with `--variables` or `--variables-stdin`. Captures cannot fill it. |
| Every test fails with the same connection error | Is the server running, and does `mcp.url` include its path (often `/mcp`)? A server that offers only stdio or legacy SSE cannot be tested. |
| HTTP 401 or 403 | The header value, including its prefix (`Bearer `). `tat` does not perform OAuth: get the token first, for example with [`setup`](#oauth--2fa--setup-hook). |
| `Tool returned an error result` | The tool reported a failure. Add `response: true` to see its message, or `expectError: true` if the failure is what you are testing. |
| JSON-RPC error on `tools/call` | Usually a wrong tool name or arguments the server rejects. `expectError` does not cover this. |
| Timeout | Raise the test's `timeout`. The call may still have run on the server; `tat` does not send it again. |
| A tool is missing from `tools/list` | The server may return several pages. Capture `nextCursor` and request the next one. |
| `mcp` is reported as an unknown or invalid field | That CLI is older than MCP support. Check `tat --version`. |

Runnable files and a local server to try them against: [examples/mcp](https://github.com/nanotinydev/tat/tree/main/examples/mcp).

### Not supported

stdio and legacy SSE transports, OAuth flows, resources, prompts, sampling, and mixing HTTP and MCP tests in one file.

---

## CLI Reference

### `tat run <file>`

Run tests from a JSON or YAML file, or from a directory (discovers all `.tat.json`, `.tat.yml`, `.tat.yaml` files recursively).

```bash
tat run tests.tat.json
tat run tests.tat.yml
tat run ./tests/          # runs all tat files in the directory
```

**Options:**

| Option | Description |
|--------|-------------|
| `--tag <tags>` | Run only suites matching the given tag(s). Comma-separated for multiple (OR logic). |
| `--suite <name>` | Run a single suite by name. |
| `--output <format>` | Output format: `console` (default), `json`, `junit` |
| `--out <file>` | Write output to a file (useful with `json` or `junit`). |
| `--bail` | Stop on the first test failure. |
| `--env-cmd <command>` | Run a shell command before tests; its JSON stdout is merged into env. Overrides `setup` on conflict. |
| `--timeout <ms>` | Set a global request timeout in milliseconds. Overrides the file-level `timeout`. Per-test `timeout` still takes priority. MCP test files default to 30000 ms when no timeout is set. |
| `--insecure` | Disable TLS certificate verification for HTTPS requests. Intended only for trusted non-local development endpoints with self-signed certificates. |
| `--test <name>` | Run a single test by name. Requires `--suite`. |
| `--variables <key=value>` | Supply a manual variable value for the run. Repeat the flag to provide multiple values. Manual values override env, setup, env-cmd, and captured values. |
| `--variables-stdin` | Read manual variables from stdin as one JSON object of strings, for example `{"token":"..."}`. Use it for secrets: unlike `--variables`, the values never appear in the process arguments. A `--variables` entry with the same key wins. Stdin is read to its end before anything runs, so a `setup` or `--env-cmd` command cannot also read from it. Invalid input is a configuration error (exit code `2`) and is never echoed. |

**Examples:**

```bash
# Run all tests
tat run tests.json

# Run only smoke-tagged suites
tat run tests.json --tag smoke

# Run suites tagged 'smoke' OR 'users'
tat run tests.json --tag smoke,users

# Run a single suite by name
tat run tests.json --suite "User API"

# Run a single test by name
tat run tests.json --suite "User API" --test "Get user"

# Run a single test that needs a captured value
tat run tests.json --suite "Workspace flow" --test "Create project" --variables workspaceId=ws-123

# Allow self-signed certificates for a trusted development endpoint
tat run tests.tat.json --insecure

# Output JSON report
tat run tests.json --output json

# Output JUnit XML for CI
tat run tests.json --output junit --out results.xml

# Stop on first failure
tat run tests.json --bail
```

HTTPS requests to `localhost`, `*.localhost`, `127.0.0.1`, and `[::1]` automatically allow self-signed certificates. Use `--insecure` only for trusted non-local development hosts.

### Exit Codes

| Code | Meaning |
|------|---------|
| `0` | All tests passed |
| `1` | One or more tests failed (including MCP tool, protocol, transport and timeout failures) |
| `2` | Configuration error (bad JSON/YAML, schema error, missing file, undefined MCP connection variables) |

### `tat validate <file>`

Validate a test file (JSON or YAML) without running any tests. Checks syntax, schema validity, and warns about any `{{variable}}` references that are not defined in `env` or produced by a preceding `capture`.

```bash
tat validate tests.tat.json
tat validate tests.tat.yml
```

Output on success:
```
tests.json: valid
```

Output with undefined variable warnings:
```
tests.json: valid (1 warning)
  [warn] test "Get user": variable "{{token}}" is not defined
```

**Exit codes:** `0` — valid (warnings do not affect exit code), `2` — invalid (bad JSON/YAML, schema error, unreadable env file).

---

## Output Formats

### Console (default)

Human-readable colored output:

```
User API [smoke, users]
  ✔ Get user (142ms)
  ✘ Create user (89ms)
    ✘ name == 'Alice'

Results: 1 passed, 1 failed (231ms)
```

### JSON (`--output json`)

Machine-readable full result object:

```json
{
  "suites": [
    {
      "name": "User API",
      "tags": ["smoke"],
      "tests": [
        {
          "name": "Get user",
          "passed": true,
          "assertions": [
            { "expr": "$status == 200", "passed": true }
          ],
          "durationMs": 142
        }
      ]
    }
  ],
  "total": 1,
  "passed": 1,
  "failed": 0,
  "durationMs": 145
}
```

### JUnit XML (`--output junit`)

Standard JUnit format for CI systems (Jenkins, GitLab CI, and similar tools):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="1" failures="0" time="0.145">
  <testsuite name="User API" tests="1" failures="0" time="0.142">
    <testcase name="Get user" time="0.142"/>
  </testsuite>
</testsuites>
```

---

## Authentication

### Static token (simplest)

If you already have a token, put it in `env.json` (gitignored) and use `{{token}}` in your tests:

```json
{ "baseUrl": "https://api.example.com", "token": "eyJhbG..." }
```

### OAuth / 2FA — `setup` hook

The `setup` field runs a shell command **before** tests. Its JSON stdout is merged into env. Because `stdin` and `stderr` are inherited from the terminal, **interactive prompts work** — including 2FA OTP entry.

`tests.tat.json`:
```json
{
  "env": { "baseUrl": "https://api.example.com" },
  "setup": "node scripts/get-token.js",
  "suites": [...]
}
```

`tests.tat.yml`:
```yaml
env:
  baseUrl: https://api.example.com
setup: node scripts/get-token.js
suites:
  - ...
```

`scripts/get-token.js`:
```javascript
import readline from 'readline';

// Step 1: Start OAuth flow (password grant or device code)
const authResp = await fetch('https://auth.example.com/oauth/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    client_id: process.env.CLIENT_ID,
    client_secret: process.env.CLIENT_SECRET,
    grant_type: 'password',
    username: 'user@example.com',
    password: process.env.PASSWORD,
  }),
});
const { mfa_token } = await authResp.json();

// Step 2: Prompt for OTP — stdin is inherited so this works interactively
const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
const otp = await new Promise(res => rl.question('Enter 2FA code: ', res));
rl.close();

// Step 3: Exchange OTP for access token
const mfaResp = await fetch('https://auth.example.com/oauth/token/mfa', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mfa_token, otp }),
});
const { access_token } = await mfaResp.json();

// Print JSON to stdout — tat captures this and merges into env
console.log(JSON.stringify({ token: access_token }));
```

Running `tat run tests.json`:
```
Running setup: node scripts/get-token.js
Enter 2FA code: 123456
Protected API
  ✔ Get profile (201ms)
Results: 1 passed (3.2s)
```

### `--env-cmd` flag (CI-friendly)

Same as `setup` but supplied at the CLI level — useful when auth differs per environment without modifying the JSON file:

```bash
# Inject token from a CI secret
tat run tests.json --env-cmd "node scripts/ci-token.js"

# Or inline for simple cases
tat run tests.json --env-cmd "node -e \"console.log(JSON.stringify({token:process.env.API_TOKEN}))\""
```

### Strategy by scenario

| Scenario | Recommended approach |
|----------|---------------------|
| Local dev, token already known | Paste into `env.local.json` (gitignored) |
| Local dev, OAuth + 2FA required | `setup` script with interactive OTP prompt |
| CI/CD with OAuth client credentials | `--env-cmd` calling a non-interactive auth script |
| CI/CD with long-lived API key | Secret in an environment variable, read by `--env-cmd` as shown above, or sent with `--variables-stdin` |

---

## CI Integration

### GitHub Actions example

This repository includes a workflow that builds the CLI and runs the large checked-in PokeAPI example as a CI proof:

```yaml
- name: Build CLI
  working-directory: tat-cli
  run: npm run build

- name: Run PokeAPI example with JUnit output
  working-directory: tat-cli
  run: |
    mkdir -p ../artifacts
    node dist/cli.js run ../examples/pokeapi-full.tat.json --output junit --out ../artifacts/pokeapi-example.junit.xml
```

That pattern gives CI systems a real `.tat` file to execute plus a JUnit artifact they can archive or parse.

### Using environment-specific configs

```bash
# Use a different env file per environment
cp env.staging.json env.local.json
tat run tests.json
```

Or pass inline via shell:

```bash
cat > env.local.json <<EOF
{ "baseUrl": "https://staging.api.example.com", "token": "$CI_API_TOKEN" }
EOF
tat run tests.json
```

---

## Full Example

**JSON:**

```json
{
  "$schema": "https://unpkg.com/@nanotiny/tiny-api-test@1.0.5/schema.json",
  "env": {
    "baseUrl": "https://api.example.com",
    "token": "your-api-token"
  },
  "suites": [
    {
      "name": "Auth",
      "tags": ["smoke", "auth"],
      "tests": [
        {
          "name": "Login returns token",
          "method": "POST",
          "url": "{{baseUrl}}/auth/login",
          "body": {
            "username": "alice",
            "password": "secret"
          },
          "assert": [
            "$status == 200",
            "token is not null"
          ],
          "capture": {
            "authToken": "token"
          }
        }
      ]
    },
    {
      "name": "Users",
      "tags": ["users"],
      "tests": [
        {
          "name": "Create user",
          "method": "POST",
          "url": "{{baseUrl}}/users",
          "headers": {
            "Authorization": "Bearer {{authToken}}"
          },
          "body": { "name": "Bob", "role": "user" },
          "assert": [
            "$status == 201",
            "name == 'Bob'",
            "id is not null"
          ],
          "capture": { "userId": "id" }
        },
        {
          "name": "Get user",
          "method": "GET",
          "url": "{{baseUrl}}/users/{{userId}}",
          "headers": {
            "Authorization": "Bearer {{authToken}}"
          },
          "assert": [
            "$status == 200",
            "name == 'Bob'",
            "role == 'user'"
          ]
        },
        {
          "name": "Update user",
          "method": "PUT",
          "url": "{{baseUrl}}/users/{{userId}}",
          "headers": {
            "Authorization": "Bearer {{authToken}}"
          },
          "body": { "name": "Bob Smith" },
          "assert": [
            "$status == 200",
            "name == 'Bob Smith'"
          ]
        },
        {
          "name": "Delete user",
          "method": "DELETE",
          "url": "{{baseUrl}}/users/{{userId}}",
          "headers": {
            "Authorization": "Bearer {{authToken}}"
          },
          "assert": ["$status == 204"]
        }
      ]
    }
  ]
}
```

**YAML:**

```yaml
env:
  baseUrl: https://api.example.com
  token: your-api-token

suites:
  - name: Auth
    tags: [smoke, auth]
    tests:
      - name: Login returns token
        method: POST
        url: "{{baseUrl}}/auth/login"
        body:
          username: alice
          password: secret
        assert:
          - "$status == 200"
          - "token is not null"
        capture:
          authToken: token

  - name: Users
    tags: [users]
    tests:
      - name: Create user
        method: POST
        url: "{{baseUrl}}/users"
        headers:
          Authorization: "Bearer {{authToken}}"
        body:
          name: Bob
          role: user
        assert:
          - "$status == 201"
          - "name == 'Bob'"
          - "id is not null"
        capture:
          userId: id

      - name: Get user
        method: GET
        url: "{{baseUrl}}/users/{{userId}}"
        headers:
          Authorization: "Bearer {{authToken}}"
        assert:
          - "$status == 200"
          - "name == 'Bob'"
          - "role == 'user'"

      - name: Update user
        method: PUT
        url: "{{baseUrl}}/users/{{userId}}"
        headers:
          Authorization: "Bearer {{authToken}}"
        body:
          name: Bob Smith
        assert:
          - "$status == 200"
          - "name == 'Bob Smith'"

      - name: Delete user
        method: DELETE
        url: "{{baseUrl}}/users/{{userId}}"
        headers:
          Authorization: "Bearer {{authToken}}"
        assert:
          - "$status == 204"
```

Run smoke tests only:

```bash
tat run tests.json --tag smoke
```

Run everything and output JUnit for CI:

```bash
tat run tests.json --output junit --out results.xml
```

---

## License

MIT
