import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/client';
import { McpAdapterError, McpClient, type McpClientOptions } from '../../src/mcp/index.js';
import {
  SERVER_TEXT_MARKER,
  startMcpFixture,
  type McpFixture,
  type McpFixtureOptions,
  type RecordedRequest,
} from '../fixtures/mcpServer.js';

// Dummy credentials: they exist only to prove they are sent and never printed.
const DUMMY_TOKEN = 'Bearer dummy-token-not-a-real-secret';
const DUMMY_API_KEY = 'dummy-api-key-not-a-real-secret';
const AUTH_HEADERS = { Authorization: DUMMY_TOKEN, 'X-Api-Key': DUMMY_API_KEY };

const MODES = ['json', 'sse'] as const;

const fixtures: McpFixture[] = [];
const clients: McpClient[] = [];

async function start(options: McpFixtureOptions): Promise<McpFixture> {
  const fixture = await startMcpFixture(options);
  fixtures.push(fixture);
  return fixture;
}

function client(fixture: McpFixture, options: Partial<McpClientOptions> = {}): McpClient {
  const created = new McpClient({ url: fixture.url, timeoutMs: 5_000, ...options });
  clients.push(created);
  return created;
}

async function rejection(promise: Promise<unknown>): Promise<McpAdapterError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(McpAdapterError);
    return error as McpAdapterError;
  }
  throw new Error('expected the operation to reject');
}

async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition was not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Everything a careless caller might print for an error. */
function printable(error: McpAdapterError): string {
  return [
    error.message,
    String(error),
    error.stack ?? '',
    JSON.stringify(error),
    JSON.stringify(Object.getOwnPropertyNames(error).map((key) => (error as unknown as Record<string, unknown>)[key])),
    String((error as { cause?: unknown }).cause ?? ''),
  ].join('\n');
}

function expectNoLeak(error: McpAdapterError, fixture?: McpFixture): void {
  const text = printable(error);
  expect(text).not.toContain('dummy-token');
  expect(text).not.toContain('dummy-api-key');
  expect(text).not.toContain(SERVER_TEXT_MARKER);
  expect((error as { cause?: unknown }).cause).toBeUndefined();
  if (fixture) {
    expect(text).not.toContain(fixture.url);
    for (const sessionId of fixture.sessions) expect(text).not.toContain(sessionId);
  }
}

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

beforeEach(() => {
  for (const method of CONSOLE_METHODS) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((created) => created.close()));
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
  // Neither the adapter nor the SDK underneath it may write diagnostics: those can quote
  // credentials, session IDs or server text.
  for (const method of CONSOLE_METHODS) expect(console[method]).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe.each(MODES)('McpClient against a real Streamable HTTP server (%s responses)', (responseMode) => {
  it('initializes, lists tools page by page and calls a tool', async () => {
    const fixture = await start({ responseMode });
    const mcp = client(fixture);

    const session = await mcp.connect();
    expect(SUPPORTED_PROTOCOL_VERSIONS).toContain(session.protocolVersion);
    expect(session.capabilities).toHaveProperty('tools');
    expect(session.serverInfo).toEqual({ name: 'tat-mcp-fixture', version: '0.0.0' });
    expect(session.sessionAssigned).toBe(false);

    const firstPage = await mcp.listTools();
    expect(firstPage.tools.map((tool) => tool.name)).toEqual(['echo', 'increment']);
    expect(firstPage.nextCursor).toBe('page-2');

    const secondPage = await mcp.listTools({ cursor: firstPage.nextCursor });
    expect(secondPage.tools.map((tool) => tool.name)).toEqual(['fail', 'stall', 'drop']);
    expect(secondPage.nextCursor).toBeUndefined();

    const result = await mcp.callTool({ name: 'echo', arguments: { message: 'hello' } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ message: 'hello' });
    expect(result.content).toEqual([{ type: 'text', text: 'hello' }]);

    // One request per operation: no hidden listing, aggregation or retry.
    expect(fixture.rpc('initialize')).toHaveLength(1);
    expect(fixture.rpc('tools/list')).toHaveLength(2);
    expect(fixture.rpc('tools/call')).toHaveLength(1);

    const contentType = responseMode === 'json' ? 'application/json' : 'text/event-stream';
    expect(await responseContentType(fixture, contentType)).toBe(true);
  });

  it('returns a tool-level error result instead of throwing', async () => {
    const fixture = await start({ responseMode });
    const mcp = client(fixture);
    await mcp.connect();

    const result = await mcp.callTool({ name: 'fail' });
    expect(result.isError).toBe(true);
  });

  it('reuses the session the server assigned and terminates it on close', async () => {
    const fixture = await start({ responseMode, stateful: true });
    const mcp = client(fixture);

    const session = await mcp.connect();
    expect(session.sessionAssigned).toBe(true);
    expect(JSON.stringify(session)).not.toContain(fixture.sessions[0]);

    await mcp.listTools();
    await mcp.callTool({ name: 'increment' });
    await mcp.callTool({ name: 'increment' });
    await mcp.close();

    expect(fixture.sessions).toHaveLength(1);
    const [sessionId] = fixture.sessions;
    const afterInitialize = fixture.requests.filter((request) => request.rpcMethod !== 'initialize');
    expect(afterInitialize.length).toBeGreaterThanOrEqual(4);
    for (const request of afterInitialize) {
      expect(request.headers['mcp-session-id']).toBe(sessionId);
      expect(request.headers['mcp-protocol-version']).toBe(session.protocolVersion);
    }
    expect(fixture.rpc('initialize')[0].headers['mcp-session-id']).toBeUndefined();
    expect(fixture.toolCalls.increment).toBe(2);
    expect(fixture.terminatedSessions).toEqual([sessionId]);
  });

  it('does not send a session termination request when no session was assigned', async () => {
    const fixture = await start({ responseMode });
    const mcp = client(fixture);
    await mcp.connect();
    await mcp.close();

    expect(fixture.requests.filter((request) => request.httpMethod === 'DELETE')).toHaveLength(0);
  });

  it('sends the configured headers on initialization and on every later request', async () => {
    const fixture = await start({ responseMode, stateful: true, requiredHeaders: AUTH_HEADERS });
    const mcp = client(fixture, { headers: AUTH_HEADERS });

    await mcp.connect();
    await mcp.listTools();
    await mcp.callTool({ name: 'echo', arguments: { message: 'hi' } });
    await mcp.close();

    const seen = new Set(fixture.requests.map((request) => request.rpcMethod ?? request.httpMethod));
    expect([...seen]).toEqual(expect.arrayContaining(['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'DELETE']));
    for (const request of fixture.requests) {
      expect(request.headers.authorization).toBe(DUMMY_TOKEN);
      expect(request.headers['x-api-key']).toBe(DUMMY_API_KEY);
    }
  });

  it('aborts a stalled tool call at the deadline and does not send it again', async () => {
    const fixture = await start({ responseMode, stateful: true });
    const mcp = client(fixture);
    await mcp.connect();

    const started = Date.now();
    const error = await rejection(mcp.callTool({ name: 'stall' }, { timeoutMs: 200 }));
    const elapsed = Date.now() - started;

    expect(error.category).toBe('timeout');
    expect(error.operation).toBe('tools/call');
    expect(error.timeoutMs).toBe(200);
    expect(elapsed).toBeLessThan(1_500);
    expectNoLeak(error, fixture);

    // The stalled exchange is closed by the client, not left open until close().
    const stalled = fixture.requests.find((request) => request.toolName === 'stall') as RecordedRequest;
    await waitFor(() => stalled.abortedByClient);

    await sleep(300);
    expect(fixture.toolCalls.stall).toBe(1);

    // The session survives a timed-out call and still closes promptly.
    const echoed = await mcp.callTool({ name: 'echo', arguments: { message: 'still here' } });
    expect(echoed.structuredContent).toEqual({ message: 'still here' });
    const closeStarted = Date.now();
    await mcp.close();
    expect(Date.now() - closeStarted).toBeLessThan(1_500);
  });

  it('cancels a tool call when the caller aborts, without sending it again', async () => {
    const fixture = await start({ responseMode });
    const mcp = client(fixture);
    await mcp.connect();

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    const error = await rejection(mcp.callTool({ name: 'stall' }, { signal: controller.signal }));

    expect(error.category).toBe('cancelled');
    expect(Date.now() - started).toBeLessThan(1_500);
    const stalled = fixture.requests.find((request) => request.toolName === 'stall') as RecordedRequest;
    await waitFor(() => stalled.abortedByClient);
    await sleep(300);
    expect(fixture.toolCalls.stall).toBe(1);
  });

  it('releases an in-flight call when the session is closed', async () => {
    const fixture = await start({ responseMode });
    const mcp = client(fixture);
    await mcp.connect();

    const pending = rejection(mcp.callTool({ name: 'stall' }));
    await waitFor(() => fixture.toolCalls.stall === 1);
    const started = Date.now();
    await mcp.close();
    const error = await pending;

    expect(error.category).toBe('cancelled');
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(fixture.toolCalls.stall).toBe(1);
  });

  it('never replays a mutating call whose connection dropped after it was sent', async () => {
    const fixture = await start({ responseMode, stateful: true });
    const mcp = client(fixture);
    await mcp.connect();

    const started = Date.now();
    const error = await rejection(mcp.callTool({ name: 'drop' }, { timeoutMs: 2_000 }));

    // Ambiguous outcome: reported as a failure, never as success, and never retried.
    expect(error.category).toBe('transport');
    expect(error.operation).toBe('tools/call');
    expect(Date.now() - started).toBeLessThan(1_000);
    expectNoLeak(error, fixture);

    await sleep(1_200);
    expect(fixture.toolCalls.drop).toBe(1);
    expect(fixture.rpc('tools/call')).toHaveLength(1);
  });

  it('times out a stalled initialization and tears the connection down', async () => {
    const fixture = await start({ responseMode, fault: 'initialize-stall' });
    const mcp = client(fixture, { timeoutMs: 200 });

    const started = Date.now();
    const error = await rejection(mcp.connect());

    expect(error.category).toBe('timeout');
    expect(error.operation).toBe('connect');
    expect(Date.now() - started).toBeLessThan(1_500);
    await waitFor(() => fixture.rpc('initialize')[0].abortedByClient);
    expect(fixture.rpc('initialize')).toHaveLength(1);

    expect((await rejection(mcp.listTools())).category).toBe('not_connected');
  });
});

/** Confirms the fixture really answered POSTs in the mode under test. */
async function responseContentType(fixture: McpFixture, expected: string): Promise<boolean> {
  const response = await fetch(fixture.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0' } },
    }),
  });
  const contentType = response.headers.get('content-type') ?? '';
  await response.body?.cancel();
  return contentType.startsWith(expected);
}

describe('McpClient failure categories', () => {
  it.each([401, 403] as const)('reports HTTP %i as unauthorized without printing credentials', async (rejectStatus) => {
    const fixture = await start({ responseMode: 'json', requiredHeaders: AUTH_HEADERS, rejectStatus });
    const mcp = client(fixture, { headers: { Authorization: 'Bearer dummy-token-wrong', 'X-Api-Key': DUMMY_API_KEY } });

    const error = await rejection(mcp.connect());

    expect(error.category).toBe('unauthorized');
    expect(error.httpStatus).toBe(rejectStatus);
    expectNoLeak(error, fixture);
    expect(fixture.rpc('initialize')).toHaveLength(1);
  });

  it('reports an endpoint nobody listens on as unreachable', async () => {
    const fixture = await start({ responseMode: 'json' });
    const url = fixture.url;
    await fixture.close();
    fixtures.length = 0;

    const mcp = new McpClient({ url, timeoutMs: 5_000, headers: AUTH_HEADERS });
    clients.push(mcp);
    const error = await rejection(mcp.connect());

    expect(error.category).toBe('unreachable');
    expect(error.networkCode).toBe('ECONNREFUSED');
    expectNoLeak(error);
    expect(printable(error)).not.toContain(url);
  });

  it('reports another HTTP failure status as http_error', async () => {
    const fixture = await start({ responseMode: 'json', stateful: true });
    const mcp = client(fixture);
    await mcp.connect();
    // The server forgets the session; the next request is answered 404 with a body.
    await fetch(fixture.url, {
      method: 'DELETE',
      headers: { 'mcp-session-id': fixture.sessions[0], 'mcp-protocol-version': '2025-06-18' },
    });

    const error = await rejection(mcp.listTools());

    expect(error.category).toBe('http_error');
    expect(error.httpStatus).toBe(404);
    expectNoLeak(error, fixture);
  });

  it('reports a protocol version outside the supported list as unsupported_protocol', async () => {
    const fixture = await start({ responseMode: 'json', fault: 'initialize-bad-protocol' });
    const mcp = client(fixture);

    const error = await rejection(mcp.connect());

    expect(error.category).toBe('unsupported_protocol');
    expect(printable(error)).not.toContain('1999-01-01');
  });

  it('refuses tool operations when the server does not advertise tools, without sending them', async () => {
    const fixture = await start({ responseMode: 'json', advertiseTools: false });
    const mcp = client(fixture);

    const session = await mcp.connect();
    expect(session.capabilities).not.toHaveProperty('tools');

    expect((await rejection(mcp.listTools())).category).toBe('missing_capability');
    expect((await rejection(mcp.callTool({ name: 'echo' }))).category).toBe('missing_capability');
    expect(fixture.rpc('tools/list')).toHaveLength(0);
    expect(fixture.rpc('tools/call')).toHaveLength(0);
  });

  it.each(['list-invalid-json', 'list-invalid-result'] as const)('reports %s as invalid_response without quoting it', async (fault) => {
    const fixture = await start({ responseMode: 'json', fault });
    const mcp = client(fixture);
    await mcp.connect();

    const error = await rejection(mcp.listTools());

    expect(error.category).toBe('invalid_response');
    expectNoLeak(error, fixture);
  });

  it('reports a JSON-RPC error with its code but not the server text', async () => {
    const fixture = await start({ responseMode: 'sse' });
    const mcp = client(fixture);
    await mcp.connect();

    const error = await rejection(mcp.callTool({ name: 'no-such-tool' }));

    expect(error.category).toBe('protocol_error');
    expect(error.rpcCode).toBe(-32602);
    expectNoLeak(error, fixture);
    expect(fixture.toolCalls['no-such-tool']).toBe(1);
  });
});

describe('McpClient lifecycle', () => {
  it('rejects operations before connect and after close', async () => {
    const fixture = await start({ responseMode: 'json' });
    const mcp = client(fixture);

    expect((await rejection(mcp.listTools())).category).toBe('not_connected');
    await mcp.connect();
    await mcp.close();
    await mcp.close();

    expect((await rejection(mcp.callTool({ name: 'echo' }))).category).toBe('not_connected');
    expect((await rejection(mcp.connect())).category).toBe('not_connected');
    expect(fixture.rpc('tools/call')).toHaveLength(0);
  });

  it('does not let a server that ignores session termination block close', async () => {
    const fixture = await start({ responseMode: 'json', stateful: true, fault: 'delete-stall' });
    const mcp = client(fixture, { timeoutMs: 300 });
    await mcp.connect();

    const started = Date.now();
    await expect(mcp.close()).resolves.toBeUndefined();

    expect(Date.now() - started).toBeLessThan(1_500);
    expect(fixture.terminatedSessions).toHaveLength(1);
    const deleteRequest = fixture.requests.find((request) => request.httpMethod === 'DELETE') as RecordedRequest;
    await waitFor(() => deleteRequest.abortedByClient);
  });

  it('cancels the session when the session signal aborts', async () => {
    const fixture = await start({ responseMode: 'sse' });
    const controller = new AbortController();
    const mcp = client(fixture, { signal: controller.signal });
    await mcp.connect();

    const pending = rejection(mcp.callTool({ name: 'stall' }));
    await waitFor(() => fixture.toolCalls.stall === 1);
    controller.abort();

    expect((await pending).category).toBe('cancelled');
    expect((await rejection(mcp.listTools())).category).toBe('not_connected');
  });
});
