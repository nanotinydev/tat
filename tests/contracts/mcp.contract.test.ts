import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

import { parseTestFile } from '../../vscode-extension/src/fileParser';
import { findPromptVariables } from '../../vscode-extension/src/promptVariables';
import { formatFailureMessages, formatTestResultResponseLines } from '../../vscode-extension/src/resultFormatting';
import { parseRunOutput } from '../../vscode-extension/src/tatRunner';
import { SERVER_TEXT_MARKER, startMcpFixture, type McpFixture, type McpFixtureOptions } from '../../tat-cli/tests/fixtures/mcpServer';

vi.mock('vscode', () => ({
  Range: class Range {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
}));

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixturesDir = path.join(rootDir, 'tests', 'contracts', 'fixtures');
const mcpDir = path.join(fixturesDir, 'mcp');
const cliPath = path.join(rootDir, 'tat-cli', 'dist', 'cli.js');

// A made-up credential. It must reach the server and must never appear in any output.
const TOKEN = 'tat-contract-mcp-token';

let mcp: McpFixture | undefined;

async function startMcp(options: Partial<McpFixtureOptions> = {}): Promise<McpFixture> {
  mcp = await startMcpFixture({
    responseMode: 'json',
    stateful: true,
    requiredHeaders: { authorization: `Bearer ${TOKEN}` },
    ...options,
  });
  return mcp;
}

afterEach(async () => {
  await mcp?.close();
  mcp = undefined;
});

async function runTat(args: string[], stdin?: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: rootDir,
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin?.end(stdin);
  });
}

function mcpVars(server: McpFixture, token = TOKEN): string[] {
  return ['--variables', `mcpUrl=${server.url}`, '--variables', `mcpToken=${token}`];
}

function expectNoSecrets(output: { stdout: string; stderr: string }, server?: McpFixture): void {
  const text = output.stdout + output.stderr;
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(SERVER_TEXT_MARKER);
  for (const session of server?.sessions ?? []) expect(text).not.toContain(session);
}

/** One initialize, one session, every later request on that session, and the session terminated. */
function expectSingleSession(server: McpFixture): void {
  expect(server.rpc('initialize')).toHaveLength(1);
  expect(server.sessions).toHaveLength(1);
  expect(server.terminatedSessions).toEqual(server.sessions);
  for (const request of [...server.rpc('tools/list'), ...server.rpc('tools/call')]) {
    expect(request.headers['mcp-session-id']).toBe(server.sessions[0]);
    expect(request.headers.authorization).toBe(`Bearer ${TOKEN}`);
  }
}

describe('MCP test files: built CLI against a local MCP server, read through the extension', () => {
  it.each(['json', 'sse'] as const)('runs a .tat.json MCP file with cursor and capture flow (%s responses)', async (responseMode) => {
    const server = await startMcp({ responseMode });
    const fixture = path.join(mcpDir, 'mcp-pass.tat.json');

    const output = await runTat(['run', fixture, '--output', 'json', ...mcpVars(server), '--variables', 'greeting=hello']);

    expect(output.status).toBe(0);
    const parsed = parseRunOutput(output.stdout, 'tat run mcp-pass.tat.json --output json');
    expect(parsed).toMatchObject({ total: 3, passed: 3, failed: 0, skipped: 0 });

    const [first, second, echo] = parsed.suites[0].tests;
    expect(parsed.suites[0].tags).toEqual(['smoke']);
    expect(first.captures).toEqual({ cursor: 'page-2' });
    expect(second.assertions.every((a) => a.passed)).toBe(true);
    expect(echo.captures).toEqual({ echoed: 'hello' });

    // The result body is reported only by the test that asked for it, and never as HTTP metadata.
    expect(first.responseBody).toBeUndefined();
    expect(echo.responseBody).toMatchObject({ structuredContent: { message: 'hello' } });
    for (const test of parsed.suites[0].tests) {
      expect(test.responseStatus).toBeUndefined();
      expect(test.responseHeaders).toBeUndefined();
    }
    const lines = formatTestResultResponseLines(echo);
    expect(lines[0]).toBe('        Response Body:');
    expect(lines.some((line) => line.includes('"message": "hello"'))).toBe(true);
    expect(lines.some((line) => line.includes('Response Status'))).toBe(false);

    expectSingleSession(server);
    expect(server.rpc('tools/list')).toHaveLength(2);
    expect(server.toolCalls).toEqual({ echo: 1 });
    expectNoSecrets(output, server);
  });

  it('runs a .tat.yml MCP file: env, captures, manual variables, skips and an expected tool error', async () => {
    const server = await startMcp({ responseMode: 'sse' });
    const fixture = path.join(mcpDir, 'mcp-flow.tat.yml');

    const output = await runTat(['run', fixture, '--output', 'json', ...mcpVars(server)]);

    expect(output.status).toBe(0);
    const parsed = parseRunOutput(output.stdout, 'tat run mcp-flow.tat.yml --output json');
    expect(parsed).toMatchObject({ total: 5, passed: 3, failed: 0, skipped: 2 });
    expect(parsed.suites[0].tests[0].captures).toEqual({ echoed: 'from-env' });
    expect(parsed.suites[0].tests[1].responseBody).toMatchObject({ structuredContent: { message: 'again-from-env' } });
    expect(parsed.suites[0].tests[2]).toMatchObject({ name: 'Skipped call', skipped: true });
    expect(parsed.suites[0].tests[3]).toMatchObject({ name: 'Expected tool error', passed: true });
    expect(parsed.suites[1].tests[0]).toMatchObject({ skipped: true });

    // Skipped tests and skipped suites never reach the server.
    expect(server.toolCalls).toEqual({ echo: 2, fail: 1 });
    expectSingleSession(server);

    // A manual variable overrides both env and an earlier capture.
    const manual = await runTat(['run', fixture, '--output', 'json', ...mcpVars(server), '--variables', 'echoed=manual']);
    const manualParsed = parseRunOutput(manual.stdout, 'tat run mcp-flow.tat.yml --output json');
    expect(manualParsed.suites[0].tests[1].responseBody).toMatchObject({ structuredContent: { message: 'again-manual' } });
  });

  it('fails tool errors, unexpected successes, assertions and protocol errors with exit code 1, without retrying', async () => {
    const server = await startMcp();
    const fixture = path.join(mcpDir, 'mcp-fail.tat.yaml');

    const output = await runTat(['run', fixture, '--output', 'json', ...mcpVars(server)]);

    expect(output.status).toBe(1);
    const parsed = parseRunOutput(output.stdout, 'tat run mcp-fail.tat.yaml --output json');
    expect(parsed).toMatchObject({ total: 5, passed: 1, failed: 4 });

    const [toolError, unexpectedSuccess, assertion, unknownTool, mutation] = parsed.suites[0].tests;
    expect(toolError.error).toMatch(/Tool returned an error result \(isError: true\)/);
    expect(unexpectedSuccess.error).toMatch(/Expected a tool error \(expectError: true\)/);
    expect(assertion.error).toBeUndefined();
    expect(formatFailureMessages(assertion)).toEqual([
      'Assertion failed: structuredContent.message == \'expected\' (actual: structuredContent.message="actual")',
    ]);
    // A protocol error is not a tool error: expectError does not make it pass.
    expect(unknownTool.passed).toBe(false);
    expect(unknownTool.error).toMatch(/-32602/);
    expect(mutation.passed).toBe(true);

    // Each tool was invoked exactly once and the one session survived every failure.
    expect(server.toolCalls).toEqual({ fail: 1, echo: 2, 'no-such-tool': 1, increment: 1 });
    expectSingleSession(server);
    expectNoSecrets(output, server);
  });

  it('reports MCP failures as valid JUnit XML and readable console output', async () => {
    const server = await startMcp();
    const fixture = path.join(mcpDir, 'mcp-fail.tat.yaml');

    const junit = await runTat(['run', fixture, '--output', 'junit', ...mcpVars(server)]);
    expect(junit.status).toBe(1);
    expect(XMLValidator.validate(junit.stdout)).toBe(true);
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(junit.stdout);
    expect(xml.testsuites).toMatchObject({ tests: '5', failures: '4' });
    const cases = xml.testsuites.testsuite.testcase as { name: string; failure?: { message: string } }[];
    expect(cases.map((testCase) => testCase.name)).toEqual([
      'Tool error without expectError',
      'Normal result with expectError',
      'Assertion failure',
      'Unknown tool',
      'Mutation after failures',
    ]);
    expect(cases[0].failure?.message).toContain('Tool returned an error result');
    expect(cases[2].failure?.message).toContain("structuredContent.message == 'expected'");
    expect(cases[4].failure).toBeUndefined();
    expectNoSecrets(junit, server);

    await server.close();
    const second = await startMcp();
    const consoleRun = await runTat(['run', fixture, ...mcpVars(second)]);
    expect(consoleRun.status).toBe(1);
    expect(consoleRun.stdout).toContain('Tool returned an error result');
    expect(consoleRun.stdout).toContain("structuredContent.message == 'expected'");
    expect(consoleRun.stdout).toContain('Results: 1 passed, 4 failed');
    expectNoSecrets(consoleRun, second);
  });

  it('prints an opted-in result body in console output', async () => {
    const server = await startMcp();

    const output = await runTat(['run', path.join(mcpDir, 'mcp-pass.tat.json'), ...mcpVars(server), '--variables', 'greeting=hello']);

    expect(output.status).toBe(0);
    expect(output.stdout).toContain('Response body:');
    expect(output.stdout).toContain('"message": "hello"');
    expect(output.stdout).not.toContain('Response status:');
    expectNoSecrets(output, server);
  });

  it('stops at the first failure with --bail and still ends the session', async () => {
    const server = await startMcp();

    const output = await runTat(['run', path.join(mcpDir, 'mcp-fail.tat.yaml'), '--output', 'json', '--bail', ...mcpVars(server)]);

    expect(output.status).toBe(1);
    expect(server.toolCalls).toEqual({ fail: 1 });
    expectSingleSession(server);
  });

  it('fails a timed-out call once, without reissuing it, and keeps using the session', async () => {
    const server = await startMcp();

    const output = await runTat(['run', path.join(mcpDir, 'mcp-stall.tat.yml'), '--output', 'json', ...mcpVars(server)]);

    expect(output.status).toBe(1);
    const parsed = parseRunOutput(output.stdout, 'tat run mcp-stall.tat.yml --output json');
    expect(parsed.suites[0].tests[0].error).toMatch(/timed out after 300ms/i);
    expect(parsed.suites[0].tests[1].passed).toBe(true);
    expect(server.toolCalls).toEqual({ stall: 1, increment: 1 });
    expectSingleSession(server);
  });

  it('does not connect when every selected test is skipped or nothing matches', async () => {
    const server = await startMcp();

    const skipped = await runTat(['run', path.join(mcpDir, 'mcp-all-skipped.tat.yml'), '--output', 'json', ...mcpVars(server)]);
    expect(skipped.status).toBe(0);
    expect(parseRunOutput(skipped.stdout, 'tat run').skipped).toBe(1);

    const noTag = await runTat(['run', path.join(mcpDir, 'mcp-pass.tat.json'), '--output', 'json', '--tag', 'nope', ...mcpVars(server)]);
    expect(noTag.status).toBe(2);

    const noTest = await runTat(['run', path.join(mcpDir, 'mcp-pass.tat.json'), '--output', 'json', '--suite', 'MCP tools', '--test', 'nope', ...mcpVars(server)]);
    expect(noTest.status).toBe(2);

    const validate = await runTat(['validate', mcpDir]);
    expect(validate.status).toBe(0);

    expect(server.requests).toHaveLength(0);
  });

  it('supports --suite/--test selection, prompting the extension for the captured variable it needs', async () => {
    const server = await startMcp();
    const fixture = path.join(mcpDir, 'mcp-flow.tat.yml');
    const selection = ['--suite', 'Capture flow', '--test', 'Echo the captured value'];

    // Without the value an earlier test would have captured, this is a configuration error
    // found before any connection is made.
    const missing = await runTat(['run', fixture, '--output', 'json', ...selection, ...mcpVars(server)]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('echoed');
    expect(server.requests).toHaveLength(0);

    // The extension finds the same variables (the connection's and the captured one) and asks for them...
    expect(await findPromptVariables(fixture, 'Capture flow', 'Echo the captured value')).toEqual([
      { variable: 'mcpUrl', mcpField: 'url', sensitive: true },
      { variable: 'mcpToken', mcpField: 'headers', sensitive: true },
      { variable: 'echoed', sourceTestName: 'Echo a variable', sensitive: true },
    ]);

    // ...and passes them the way the CLI expects: through stdin, so no value is in the arguments.
    const stdinArgs = ['run', fixture, '--output', 'json', ...selection, '--variables-stdin'];
    expect(stdinArgs.join(' ')).not.toContain(TOKEN);
    const output = await runTat(stdinArgs, JSON.stringify({ mcpUrl: server.url, mcpToken: TOKEN, echoed: 'prompted' }));
    expectNoSecrets(output, server);
    expect(output.status).toBe(0);
    const parsed = parseRunOutput(output.stdout, 'tat run');
    expect(parsed.total).toBe(1);
    expect(parsed.suites[0].tests[0].responseBody).toMatchObject({ structuredContent: { message: 'again-prompted' } });
    expect(server.toolCalls).toEqual({ echo: 1 });
    expectSingleSession(server);
  });

  it('fails every test, safely, when the server rejects the credentials', async () => {
    const server = await startMcp();

    const output = await runTat(['run', path.join(mcpDir, 'mcp-pass.tat.json'), '--output', 'json', ...mcpVars(server, 'wrong-token-value'), '--variables', 'greeting=hello']);

    expect(output.status).toBe(1);
    const parsed = parseRunOutput(output.stdout, 'tat run');
    expect(parsed).toMatchObject({ total: 3, failed: 3 });
    const errors = new Set(parsed.suites[0].tests.map((test) => test.error));
    expect(errors.size).toBe(1);
    expect([...errors][0]).toMatch(/401/);
    // Initialization was attempted once; nothing reconnected for the later tests.
    expect(server.rpc('initialize')).toHaveLength(1);
    expect(server.toolCalls).toEqual({});
    expect(output.stdout + output.stderr).not.toContain('wrong-token-value');
    expectNoSecrets(output, server);
  });

  it('fails tests (exit 1) when the server cannot be reached', async () => {
    const server = await startMcp();
    const deadUrl = server.url;
    await server.close();
    mcp = undefined;

    const output = await runTat(['run', path.join(mcpDir, 'mcp-stall.tat.yml'), '--output', 'json', '--variables', `mcpUrl=${deadUrl}`, '--variables', `mcpToken=${TOKEN}`, '--timeout', '2000']);

    expect(output.status).toBe(1);
    const parsed = parseRunOutput(output.stdout, 'tat run');
    expect(parsed.failed).toBe(2);
    expect(parsed.suites[0].tests[0].error).toBeTruthy();
    expectNoSecrets(output);
  });

  it('rejects malformed --variables-stdin input (exit 2) without repeating it or contacting the server', async () => {
    const server = await startMcp();
    const args = ['run', path.join(mcpDir, 'mcp-pass.tat.json'), '--output', 'json', '--variables-stdin'];

    for (const input of [`{"mcpToken": "${TOKEN}"`, `["${TOKEN}"]`, `{"mcpToken": {"value": "${TOKEN}"}}`]) {
      const output = await runTat(args, input);
      expect(output.status).toBe(2);
      expect(output.stdout).toBe('');
      expect(output.stderr).toContain('Invalid --variables-stdin input');
      expectNoSecrets(output, server);
    }
    expect(server.requests).toHaveLength(0);
  });

  it('treats undefined mcp variables as a configuration error (exit 2) without output on stdout', async () => {
    const output = await runTat(['run', path.join(mcpDir, 'mcp-pass.tat.json'), '--output', 'json']);

    expect(output.status).toBe(2);
    expect(output.stdout.trim()).toBe('');
    expect(output.stderr).toContain('MCP configuration requires "{{mcpUrl}}", "{{mcpToken}}"');
  });
});

describe('MCP test files: validation through the CLI and the extension', () => {
  const invalidDir = path.join(fixturesDir, 'mcp-invalid');
  const invalidFiles = readdirSync(invalidDir);

  it.each(invalidFiles)('rejects %s for validate, run and the extension alike', async (file) => {
    const fixture = path.join(invalidDir, file);

    const validate = await runTat(['validate', fixture]);
    expect(validate.status).toBe(2);
    expect(validate.stderr).toContain('Schema validation failed');

    const run = await runTat(['run', fixture, '--output', 'json']);
    expect(run.status).toBe(2);
    expect(run.stdout.trim()).toBe('');

    expect(parseTestFile(readFileSync(fixture, 'utf-8'), fixture).schemaError).toMatch(/^Schema validation failed:/);
  });

  it.each(readdirSync(mcpDir))('lists the suites and tests of %s in the extension without a schema error', (file) => {
    const fixture = path.join(mcpDir, file);
    const parsed = parseTestFile(readFileSync(fixture, 'utf-8'), fixture);

    expect(parsed.schemaError).toBeUndefined();
    expect(parsed.suites.length).toBeGreaterThan(0);
    expect(parsed.suites[0].tests.length).toBeGreaterThan(0);
  });
});

describe('directories that mix HTTP and MCP test files', () => {
  let http: Server;
  let baseUrl: string;

  beforeAll(async () => {
    http = createServer((req, res) => {
      res.writeHead(req.url === '/users/1' ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/users/1' ? { id: 1, name: 'Ada' } : { error: 'not found' }));
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', () => resolve()));
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('Failed to start HTTP server.');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => http.close(() => resolve()));
  });

  it('runs each file in its own mode and reports an unusable MCP file as a configuration error', async () => {
    const server = await startMcp();
    const mixedDir = path.join(fixturesDir, 'mixed');

    const output = await runTat(['run', mixedDir, '--output', 'json', '--variables', `baseUrl=${baseUrl}`, ...mcpVars(server)]);

    expect(output.status).toBe(2);
    const json = JSON.parse(output.stdout);
    expect(json.files.map((file: { file: string }) => file.file)).toEqual(['a-http.tat.json', 'b-mcp.tat.yml']);
    expect(json.files.every((file: { result: { failed: number; passed: number } }) => file.result.failed === 0 && file.result.passed === 1)).toBe(true);
    expect(json.errors).toHaveLength(1);
    expect(json.errors[0].file).toBe('c-mcp-missing-variable.tat.yml');
    expect(json.errors[0].error).toContain('MCP configuration requires "{{undefinedMcpUrl}}"');
    expectSingleSession(server);
    expectNoSecrets(output, server);
  });

  it('passes (exit 0) once every file can be configured, with one MCP session per MCP file', async () => {
    const server = await startMcp();
    const mixedDir = path.join(fixturesDir, 'mixed');

    for (const format of ['json', 'junit', 'console']) {
      const output = await runTat([
        'run', mixedDir, '--output', format,
        '--variables', `baseUrl=${baseUrl}`, ...mcpVars(server), '--variables', `undefinedMcpUrl=${server.url}`,
      ]);

      expect(output.status).toBe(0);
      if (format === 'junit') expect(XMLValidator.validate(output.stdout)).toBe(true);
      expectNoSecrets(output, server);
    }

    // Three runs, two MCP files each: six sessions, each initialized once and terminated.
    expect(server.rpc('initialize')).toHaveLength(6);
    expect(server.terminatedSessions).toEqual(server.sessions);
  });
});
