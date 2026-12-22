import { describe, expect, it, vi } from 'vitest';
import { ConfigurationError } from '../../src/execution.js';
import { McpAdapterError } from '../../src/mcp/errors.js';
import {
  createMcpExecutor,
  EXPECTED_TOOL_ERROR_MESSAGE,
  TOOL_ERROR_MESSAGE,
  type McpSession,
} from '../../src/mcp/testExecutor.js';
import type { McpClientOptions } from '../../src/mcp/client.js';
import { run } from '../../src/runner.js';
import type { McpConfig, McpTest, Suite } from '../../src/types.js';

const config: McpConfig = {
  transport: 'streamable-http',
  url: '{{mcpUrl}}',
  headers: { Authorization: 'Bearer {{token}}' },
};
const fileVars = { mcpUrl: 'http://127.0.0.1:9/mcp', token: 'SECRET-TOKEN' };

function fakeSession(overrides: Partial<McpSession> = {}) {
  const session = {
    connect: vi.fn(async () => {}),
    listTools: vi.fn(async () => ({ tools: [{ name: 'echo' }], nextCursor: 'page-2' }) as Record<string, unknown>),
    callTool: vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => ({
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: { echoed: params.arguments ?? null },
    }) as Record<string, unknown>),
    close: vi.fn(async () => {}),
    ...overrides,
  };
  const created: McpClientOptions[] = [];
  const createSession = (options: McpClientOptions) => {
    created.push(options);
    return session as unknown as McpSession;
  };
  return { session, created, createSession };
}

const call = (name: string, extra: Partial<McpTest> = {}): McpTest => ({
  name,
  method: 'tools/call',
  params: { name: 'echo' },
  assert: [],
  ...extra,
} as McpTest);
const list = (name: string, extra: Partial<McpTest> = {}): McpTest => ({
  name,
  method: 'tools/list',
  assert: [],
  ...extra,
} as McpTest);
const suite = (tests: McpTest[], extra: Partial<Suite<McpTest>> = {}): Suite<McpTest> => ({ name: 'S', tests, ...extra });

describe('createMcpExecutor — configuration', () => {
  it('resolves the url and headers once from file-level variables', async () => {
    const fake = fakeSession();
    const executor = createMcpExecutor(config, { createSession: fake.createSession, timeoutMs: 1234 });

    await executor.prepare(fileVars);

    expect(fake.created).toEqual([
      { url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer SECRET-TOKEN' }, timeoutMs: 1234 },
    ]);
    expect(fake.session.connect).not.toHaveBeenCalled();
  });

  it('defaults the timeout to 30 seconds', async () => {
    const fake = fakeSession();
    await createMcpExecutor({ transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp' }, { createSession: fake.createSession }).prepare({});

    expect(fake.created[0].timeoutMs).toBe(30_000);
  });

  it('refuses to start when an mcp variable is undefined, without contacting anything', async () => {
    const fake = fakeSession();
    const executor = createMcpExecutor(config, { createSession: fake.createSession });

    expect(() => executor.prepare({ mcpUrl: 'http://127.0.0.1:9/mcp' })).toThrow(ConfigurationError);
    expect(() => executor.prepare({ mcpUrl: 'http://127.0.0.1:9/mcp' })).toThrow(/"\{\{token\}\}".*--variables token=<value>/);
    expect(fake.created).toHaveLength(0);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'treats the inherited property name "%s" as undefined, without creating a session',
    (name) => {
      const fake = fakeSession();
      const executor = createMcpExecutor(
        { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp', headers: { 'X-Test': `{{${name}}}` } },
        { createSession: fake.createSession },
      );

      expect(() => executor.prepare({})).toThrow(ConfigurationError);
      expect(() => executor.prepare({})).toThrow(`"{{${name}}}"`);
      expect(fake.created).toHaveLength(0);
      expect(fake.session.connect).not.toHaveBeenCalled();
    },
  );

  it('accepts a variable whose name matches an inherited property when it is really defined', async () => {
    const fake = fakeSession();
    const executor = createMcpExecutor(
      { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp', headers: { 'X-Test': '{{constructor}}-{{toString}}' } },
      { createSession: fake.createSession },
    );

    await executor.prepare({ constructor: 'own', toString: 'value' } as unknown as Record<string, string>);

    expect(fake.created[0].headers).toEqual({ 'X-Test': 'own-value' });
  });

  it('turns an unusable url into a configuration error that does not repeat it', async () => {
    const executor = createMcpExecutor({ transport: 'streamable-http', url: 'ftp://user:PASSWORD@host/mcp' });

    let error: unknown;
    try {
      await executor.prepare({});
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(ConfigurationError);
    expect((error as Error).message).not.toContain('PASSWORD');
    expect((error as Error).message).not.toContain('host');
  });
});

describe('createMcpExecutor — run semantics', () => {
  async function runMcp(suites: Suite<McpTest>[], fake = fakeSession(), opts: Parameters<typeof run<McpTest>>[2] = {}, env: Record<string, string> = fileVars) {
    const result = await run<McpTest>(suites, env, {
      ...opts,
      executor: createMcpExecutor(config, { createSession: fake.createSession, timeoutMs: 5000 }),
    });
    return { result, ...fake };
  }

  it('connects once, reuses the session for every test, and closes it once', async () => {
    const { result, session, created } = await runMcp([
      suite([list('a'), call('b'), call('c')]),
      suite([call('d')], { name: 'Second' }),
    ]);

    expect(result.passed).toBe(4);
    expect(created).toHaveLength(1);
    expect(session.connect).toHaveBeenCalledTimes(1);
    expect(session.listTools).toHaveBeenCalledTimes(1);
    expect(session.callTool).toHaveBeenCalledTimes(3);
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('does not create or connect a session when every selected test is skipped', async () => {
    const { result, session, created } = await runMcp([
      suite([call('a', { skip: true })]),
      suite([call('b')], { name: 'Skipped suite', skip: true }),
    ]);

    expect(result).toMatchObject({ total: 2, skipped: 2, passed: 0, failed: 0 });
    expect(created).toHaveLength(0);
    expect(session.connect).not.toHaveBeenCalled();
  });

  it('does not require mcp variables when nothing will run', async () => {
    const { result, created } = await runMcp([suite([call('a', { skip: true })])], fakeSession(), {}, {});

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
  });

  it('does not invoke skipped tests but still runs the others', async () => {
    const { result, session } = await runMcp([suite([call('a', { skip: true }), call('b')])]);

    expect(result).toMatchObject({ skipped: 1, passed: 1 });
    expect(session.callTool).toHaveBeenCalledTimes(1);
  });

  it('exposes the raw result as $body with spread fields and $duration, and no $status or $headers', async () => {
    const { result } = await runMcp([suite([
      call('ctx', {
        params: { name: 'echo', arguments: { a: 1 } },
        assert: [
          '$body.structuredContent.echoed.a == 1',
          'structuredContent.echoed.a == 1',
          "content.type == 'text'",
          '$duration >= 0',
          '$status is null',
          '$headers is null',
        ],
      } as Partial<McpTest>),
    ])]);

    expect(result.suites[0].tests[0].assertions.map((a) => a.passed)).toEqual([true, true, true, true, true, true]);
    expect(result.suites[0].tests[0]).not.toHaveProperty('responseStatus');
    expect(result.suites[0].tests[0]).not.toHaveProperty('responseHeaders');
  });

  it('interpolates params from env, captures and manual variables, with manual variables winning', async () => {
    const { result, session } = await runMcp(
      [suite([
        list('first', { capture: { cursor: 'nextCursor', toolName: 'tools.name' } }),
        list('second', { params: { cursor: '{{cursor}}' } } as Partial<McpTest>),
        call('third', { params: { name: '{{toolName}}', arguments: { who: '{{who}}', nested: [{ t: '{{token}}' }] } } } as Partial<McpTest>),
      ])],
      fakeSession(),
      { variables: { who: 'manual' } },
      { ...fileVars, who: 'env' },
    );

    expect(result.passed).toBe(3);
    expect(result.suites[0].tests[0].captures).toEqual({ cursor: 'page-2', toolName: 'echo' });
    expect(session.listTools.mock.calls[0][0]).toEqual({});
    expect(session.listTools.mock.calls[1][0]).toEqual({ cursor: 'page-2' });
    expect(session.callTool.mock.calls[0][0]).toEqual({
      name: 'echo',
      arguments: { who: 'manual', nested: [{ t: 'SECRET-TOKEN' }] },
    });
  });

  it('never lets a capture change the session url or headers', async () => {
    const { created } = await runMcp([suite([
      list('capture', { capture: { token: 'nextCursor', mcpUrl: 'nextCursor' } }),
      call('after'),
    ])]);

    expect(created).toEqual([expect.objectContaining({ url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer SECRET-TOKEN' } })]);
  });

  it('uses the per-test timeout, falling back to the run timeout', async () => {
    const { session } = await runMcp([suite([call('a', { timeout: 77 }), call('b')])]);

    expect(session.callTool.mock.calls.map((c) => (c as unknown[])[1])).toEqual([{ timeoutMs: 77 }, { timeoutMs: 5000 }]);
  });

  it('includes the result body only when the test opts in', async () => {
    const { result } = await runMcp([suite([call('quiet'), call('true', { response: true }), call('body', { response: { body: true } })])]);

    const [quiet, withTrue, withBody] = result.suites[0].tests;
    expect(quiet).not.toHaveProperty('responseBody');
    expect(withTrue.responseBody).toMatchObject({ content: [{ type: 'text', text: 'ok' }] });
    expect(withBody.responseBody).toEqual(withTrue.responseBody);
  });

  describe('tool errors', () => {
    const toolError = { isError: true, content: [{ type: 'text', text: 'boom' }] };
    const failing = () => fakeSession({ callTool: vi.fn(async () => toolError) });

    it('fails a tool error by default, even with no assertions', async () => {
      const { result } = await runMcp([suite([call('a')])], failing());

      expect(result.failed).toBe(1);
      expect(result.suites[0].tests[0]).toMatchObject({ passed: false, error: TOOL_ERROR_MESSAGE, assertions: [] });
    });

    it('fails a tool error by default even when every assertion passes', async () => {
      const { result } = await runMcp([suite([call('a', { assert: ['isError == true'] })])], failing());

      expect(result.suites[0].tests[0]).toMatchObject({ passed: false, error: TOOL_ERROR_MESSAGE });
      expect(result.suites[0].tests[0].assertions[0].passed).toBe(true);
    });

    it('passes an expected tool error and still evaluates assertions and captures', async () => {
      const { result } = await runMcp([suite([
        call('a', { expectError: true, assert: ["content.text == 'boom'"], capture: { text: 'content.text' } } as Partial<McpTest>),
      ])], failing());

      expect(result.suites[0].tests[0]).toMatchObject({ passed: true, captures: { text: 'boom' } });
      expect(result.suites[0].tests[0]).not.toHaveProperty('error');
    });

    it('fails an expected tool error whose assertion fails', async () => {
      const { result } = await runMcp([suite([
        call('a', { expectError: true, assert: ["content.text == 'other'"] } as Partial<McpTest>),
      ])], failing());

      expect(result.suites[0].tests[0].passed).toBe(false);
      expect(result.suites[0].tests[0]).not.toHaveProperty('error');
    });

    it('fails a normal result when a tool error was expected', async () => {
      const { result } = await runMcp([suite([call('a', { expectError: true } as Partial<McpTest>)])]);

      expect(result.suites[0].tests[0]).toMatchObject({ passed: false, error: EXPECTED_TOOL_ERROR_MESSAGE });
    });

    it('does not put tool-returned text into the error message', async () => {
      const { result } = await runMcp([suite([call('a')])], failing());

      expect(JSON.stringify(result)).not.toContain('boom');
    });
  });

  describe('protocol, transport and timeout errors', () => {
    it.each(['timeout', 'transport', 'protocol_error', 'invalid_response', 'unauthorized'] as const)(
      'always fails on a %s error, even with expectError',
      async (category) => {
        const error = new McpAdapterError(category, 'tools/call', { timeoutMs: 50, rpcCode: -32602, httpStatus: 401 });
        const fake = fakeSession({ callTool: vi.fn(async () => { throw error; }) });
        const { result, session } = await runMcp([suite([call('a', { expectError: true } as Partial<McpTest>), call('b')])], fake);

        expect(result.failed).toBe(2);
        expect(result.suites[0].tests[0]).toMatchObject({ passed: false, error: error.message, assertions: [] });
        // One attempt per test: no retry, no reconnect.
        expect(session.callTool).toHaveBeenCalledTimes(2);
        expect(session.connect).toHaveBeenCalledTimes(1);
        expect(session.close).toHaveBeenCalledTimes(1);
      },
    );

    it('fails every test with the same error when initialization fails, without reconnecting', async () => {
      const error = new McpAdapterError('unauthorized', 'connect', { httpStatus: 401 });
      const fake = fakeSession({ connect: vi.fn(async () => { throw error; }) });
      const { result, session } = await runMcp([suite([list('a'), call('b')])], fake);

      expect(result.failed).toBe(2);
      expect(result.suites[0].tests.map((t) => t.error)).toEqual([error.message, error.message]);
      expect(session.connect).toHaveBeenCalledTimes(1);
      expect(session.callTool).not.toHaveBeenCalled();
      expect(session.close).toHaveBeenCalledTimes(1);
    });

    it('closes the session when a test throws something unexpected', async () => {
      const fake = fakeSession({ callTool: vi.fn(async () => { throw new TypeError('bug'); }) });

      await expect(runMcp([suite([call('a')])], fake)).rejects.toThrow('bug');
      expect(fake.session.close).toHaveBeenCalledTimes(1);
    });

    it('never puts credentials into results', async () => {
      const error = new McpAdapterError('http_error', 'tools/call', { httpStatus: 500 });
      const fake = fakeSession({ callTool: vi.fn(async () => { throw error; }) });
      const { result } = await runMcp([suite([call('a')])], fake);

      expect(JSON.stringify(result)).not.toContain('SECRET-TOKEN');
    });
  });

  it('stops at the first failure with bail and still closes the session', async () => {
    const fake = fakeSession({ callTool: vi.fn(async () => ({ isError: true, content: [] })) });
    const { result, session } = await runMcp([suite([call('a'), call('b')]), suite([call('c')], { name: 'Later' })], fake, { bail: true });

    expect(session.callTool).toHaveBeenCalledTimes(1);
    expect(result.failed).toBe(1);
    expect(session.close).toHaveBeenCalledTimes(1);
  });

  it('connects only for the selected test when --test is used', async () => {
    const { result, session } = await runMcp([suite([call('a'), call('b')])], fakeSession(), { testName: 'b' });

    expect(result.total).toBe(1);
    expect(session.connect).toHaveBeenCalledTimes(1);
    expect(session.callTool).toHaveBeenCalledTimes(1);
  });
});
