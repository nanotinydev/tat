import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  UnauthorizedError,
  type FetchLike,
} from '@modelcontextprotocol/client';
import {
  DEFAULT_MCP_TIMEOUT_MS,
  McpAdapterError,
  McpClient,
  toMcpAdapterError,
  type McpErrorCategory,
} from '../../src/mcp/index.js';

const SECRET = 'dummy-secret-not-real';

function thrown(run: () => unknown): McpAdapterError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(McpAdapterError);
    return error as McpAdapterError;
  }
  throw new Error('expected a throw');
}

/** A fetch that never answers but honours abort, like a server that accepted the socket and stalled. */
function hangingFetch(calls: Array<{ url: string; init: RequestInit | undefined }>): FetchLike {
  return (input, init) => {
    calls.push({ url: String(input), init });
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    });
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('McpClient options', () => {
  it.each([
    ['', 'empty'],
    ['not a url', 'relative'],
    ['ftp://example.test/mcp', 'unsupported scheme'],
    ['stdio://local', 'non-HTTP transport'],
  ])('rejects endpoint %j (%s)', (url) => {
    const error = thrown(() => new McpClient({ url }));
    expect(error.category).toBe('invalid_options');
  });

  it('rejects credentials in the URL without repeating them', () => {
    const error = thrown(() => new McpClient({ url: `https://user:${SECRET}@example.test/mcp` }));
    expect(error.category).toBe('invalid_options');
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain('example.test');
  });

  it.each(['Mcp-Session-Id', 'MCP-Protocol-Version', 'Accept', 'content-type', 'Last-Event-ID'])(
    'rejects the transport-managed header %s',
    (name) => {
      const error = thrown(() => new McpClient({ url: 'https://example.test/mcp', headers: { [name]: 'x' } }));
      expect(error.category).toBe('invalid_options');
    },
  );

  it('rejects malformed headers without repeating their names or values', () => {
    const cases: Array<Record<string, unknown>> = [
      { Authorization: `Bearer ${SECRET}\r\nX-Injected: 1` },
      { [`bad name ${SECRET}`]: 'value' },
      { Authorization: 42 },
      { Authorization: `Bearer ${SECRET}`, authorization: `Bearer ${SECRET}-2` },
    ];
    for (const headers of cases) {
      const error = thrown(() => new McpClient({
        url: 'https://example.test/mcp',
        headers: headers as Record<string, string>,
      }));
      expect(error.category).toBe('invalid_options');
      expect(error.message).not.toContain(SECRET);
    }
  });

  it.each([0, -1, 1.5, Number.NaN, 2_147_483_648, '30000'])('rejects timeout %j', (timeoutMs) => {
    const error = thrown(() => new McpClient({ url: 'https://example.test/mcp', timeoutMs: timeoutMs as number }));
    expect(error.category).toBe('invalid_options');
  });

  it('validates tool call parameters before sending anything', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const mcp = new McpClient({ url: 'https://example.test/mcp', fetch: hangingFetch(calls) });

    await expect(mcp.callTool({ name: '' })).rejects.toMatchObject({ category: 'invalid_options' });
    await expect(mcp.callTool({ name: 'x', arguments: [] as unknown as Record<string, unknown> }))
      .rejects.toMatchObject({ category: 'invalid_options' });
    await expect(mcp.listTools({ cursor: 7 as unknown as string })).rejects.toMatchObject({ category: 'invalid_options' });
    expect(calls).toHaveLength(0);
  });
});

describe('McpClient deadlines and transport settings', () => {
  it('defaults to a 30 second initialization deadline', async () => {
    expect(DEFAULT_MCP_TIMEOUT_MS).toBe(30_000);
    vi.useFakeTimers();
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const mcp = new McpClient({ url: 'https://example.test/mcp', fetch: hangingFetch(calls) });

    let outcome: unknown;
    void mcp.connect().catch((error: unknown) => { outcome = error; });

    await vi.advanceTimersByTimeAsync(29_999);
    expect(outcome).toBeUndefined();
    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(McpAdapterError);
    expect(outcome).toMatchObject({ category: 'timeout', operation: 'connect', timeoutMs: 30_000 });
    // The stalled request was aborted, and it was sent once.
    expect(calls[0].init?.signal?.aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('honours a configured deadline', async () => {
    vi.useFakeTimers();
    const mcp = new McpClient({ url: 'https://example.test/mcp', timeoutMs: 1_234, fetch: hangingFetch([]) });

    let outcome: unknown;
    void mcp.connect().catch((error: unknown) => { outcome = error; });
    await vi.advanceTimersByTimeAsync(1_233);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toMatchObject({ category: 'timeout', timeoutMs: 1_234 });
  });

  it('refuses to connect once the session signal has aborted', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const mcp = new McpClient({
      url: 'https://example.test/mcp',
      signal: AbortSignal.abort(),
      fetch: hangingFetch(calls),
    });

    await expect(mcp.connect()).rejects.toMatchObject({ category: 'cancelled' });
    expect(calls).toHaveLength(0);
  });

  it('sends the configured headers and leaves TLS validation to the runtime', async () => {
    const tlsEnvBefore = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const mcp = new McpClient({
      url: 'https://example.test/mcp',
      headers: { Authorization: `Bearer ${SECRET}` },
      timeoutMs: 50,
      fetch: hangingFetch(calls),
    });

    await expect(mcp.connect()).rejects.toMatchObject({ category: 'timeout' });

    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe('https://example.test/mcp');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${SECRET}`);
    // No custom dispatcher/agent is handed to fetch and no process-wide TLS switch is flipped,
    // so certificate validation is whatever Node does by default.
    expect(init).not.toHaveProperty('dispatcher');
    expect(init).not.toHaveProperty('agent');
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(tlsEnvBefore);
  });

  it('close() before connect resolves and makes the client unusable', async () => {
    const mcp = new McpClient({ url: 'https://example.test/mcp', fetch: hangingFetch([]) });
    await expect(mcp.close()).resolves.toBeUndefined();
    await expect(mcp.connect()).rejects.toMatchObject({ category: 'not_connected' });
  });
});

describe('toMcpAdapterError', () => {
  const leaky = `Bearer ${SECRET} at https://example.test/mcp body={"token":"${SECRET}"}`;

  const cases: Array<[string, unknown, McpErrorCategory]> = [
    ['UnauthorizedError', new UnauthorizedError(leaky), 'unauthorized'],
    ['HTTP 401', new SdkHttpError(SdkErrorCode.ClientHttpAuthentication, leaky, { status: 401 }), 'unauthorized'],
    ['HTTP 403', new SdkHttpError(SdkErrorCode.ClientHttpForbidden, leaky, { status: 403 }), 'unauthorized'],
    ['HTTP 500', new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, leaky, { status: 500, body: leaky }), 'http_error'],
    ['SDK timeout', new SdkError(SdkErrorCode.RequestTimeout, leaky), 'timeout'],
    ['SDK capability', new SdkError(SdkErrorCode.CapabilityNotSupported, leaky), 'missing_capability'],
    ['SDK invalid result', new SdkError(SdkErrorCode.InvalidResult, leaky, { leaky }), 'invalid_response'],
    ['SDK unexpected content', new SdkError(SdkErrorCode.ClientHttpUnexpectedContent, leaky), 'invalid_response'],
    ['SDK connection closed', new SdkError(SdkErrorCode.ConnectionClosed, leaky), 'transport'],
    ['SDK send failed', new SdkError(SdkErrorCode.SendFailed, leaky), 'transport'],
    ['JSON-RPC error', new ProtocolError(-32000, leaky, { leaky }), 'protocol_error'],
    ['malformed JSON', new SyntaxError(`Unexpected token in ${leaky}`), 'invalid_response'],
    ['unknown error', new Error(leaky), 'transport'],
    ['non-error value', leaky, 'transport'],
  ];

  it.each(cases)('maps %s to a safe error', (_label, input, category) => {
    const error = toMcpAdapterError(input, 'tools/call');

    expect(error.category).toBe(category);
    expect(error.operation).toBe('tools/call');
    const printed = `${error.message}\n${error.stack}\n${JSON.stringify(error)}`;
    expect(printed).not.toContain(SECRET);
    expect(printed).not.toContain('example.test');
    expect((error as { cause?: unknown }).cause).toBeUndefined();
  });

  it('keeps the HTTP status and JSON-RPC code as structured details', () => {
    expect(toMcpAdapterError(new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, 'x', { status: 502 }), 'tools/list'))
      .toMatchObject({ category: 'http_error', httpStatus: 502 });
    expect(toMcpAdapterError(new ProtocolError(-32601, 'x'), 'tools/list'))
      .toMatchObject({ category: 'protocol_error', rpcCode: -32601 });
  });

  it('separates a failed connection attempt from a connection lost mid-operation', () => {
    const refused = new TypeError('fetch failed', { cause: Object.assign(new Error(leaky), { code: 'ECONNREFUSED' }) });

    expect(toMcpAdapterError(refused, 'connect')).toMatchObject({ category: 'unreachable', networkCode: 'ECONNREFUSED' });
    expect(toMcpAdapterError(refused, 'tools/call')).toMatchObject({ category: 'transport', networkCode: 'ECONNREFUSED' });
  });

  it('reports certificate failures as unreachable with the TLS error code', () => {
    const tls = new TypeError('fetch failed', {
      cause: Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
    });
    expect(toMcpAdapterError(tls, 'connect')).toMatchObject({
      category: 'unreachable',
      networkCode: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
  });

  it('ignores error codes that are not enum-like', () => {
    const odd = new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: `code ${SECRET}` }) });
    const error = toMcpAdapterError(odd, 'connect');
    expect(error.category).toBe('unreachable');
    expect(error.networkCode).toBeUndefined();
    expect(error.message).not.toContain(SECRET);
  });

  it('classifies handshake failures by phase', () => {
    expect(toMcpAdapterError(new Error("Server's protocol version is not supported: 1999-01-01"), 'connect').category)
      .toBe('unsupported_protocol');
    expect(toMcpAdapterError(new Error(leaky), 'connect').category).toBe('invalid_response');
  });

  it('returns adapter errors unchanged', () => {
    const original = new McpAdapterError('timeout', 'connect', { timeoutMs: 5 });
    expect(toMcpAdapterError(original, 'tools/call')).toBe(original);
  });
});
