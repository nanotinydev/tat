import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  ProtocolError,
  Server,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';

/**
 * Deterministic local MCP server for adapter tests.
 *
 * It is a real Streamable HTTP server built on the official server SDK, listening on a dynamic
 * loopback port. Fault cases that the SDK would never produce (stalls, dropped sockets, malformed
 * bodies, a bogus protocol version) are answered directly at the HTTP layer before the SDK sees
 * the request. Every credential and marker below is a dummy value that exists only in tests.
 */

/** Text the fixture puts in error bodies and JSON-RPC errors; it must never reach adapter errors. */
export const SERVER_TEXT_MARKER = 'FIXTURE-SERVER-TEXT';

export type McpFixtureFault =
  | 'initialize-stall'
  | 'initialize-bad-protocol'
  | 'list-invalid-json'
  | 'list-invalid-result'
  | 'delete-stall';

export interface McpFixtureOptions {
  /** How POST responses are delivered: a single JSON body, or an SSE stream. */
  responseMode: 'json' | 'sse';
  /** Assign an `Mcp-Session-Id` at initialization and require it afterwards. */
  stateful?: boolean;
  /** Headers every request must carry with exactly these values, otherwise 401 (or 403). */
  requiredHeaders?: Record<string, string>;
  /** Status used when `requiredHeaders` do not match. */
  rejectStatus?: 401 | 403;
  /** Set to false to initialize without the tools capability. */
  advertiseTools?: boolean;
  fault?: McpFixtureFault;
}

export interface RecordedRequest {
  httpMethod: string;
  /** JSON-RPC method of a POST body, when it has one. */
  rpcMethod?: string;
  /** `params.name` of a tools/call. */
  toolName?: string;
  headers: IncomingHttpHeaders;
  /** True once the client closed the connection before the response finished. */
  abortedByClient: boolean;
}

export interface McpFixture {
  url: string;
  requests: RecordedRequest[];
  /** Number of times each tool was invoked, counted when the request arrived. */
  toolCalls: Record<string, number>;
  /** Session IDs the server assigned, in order. */
  sessions: string[];
  /** Session IDs the client asked to terminate with DELETE. */
  terminatedSessions: string[];
  rpc(method: string): RecordedRequest[];
  close(): Promise<void>;
}

const TOOLS_PAGE_1 = [
  { name: 'echo', description: 'Returns its message', inputSchema: { type: 'object' as const } },
  { name: 'increment', description: 'Mutates a counter', inputSchema: { type: 'object' as const } },
];
const TOOLS_PAGE_2 = [
  { name: 'fail', description: 'Reports a tool-level error', inputSchema: { type: 'object' as const } },
  { name: 'stall', description: 'Never answers', inputSchema: { type: 'object' as const } },
  { name: 'drop', description: 'Runs, then drops the connection', inputSchema: { type: 'object' as const } },
];
const NEXT_CURSOR = 'page-2';

export async function startMcpFixture(options: McpFixtureOptions): Promise<McpFixture> {
  const requests: RecordedRequest[] = [];
  const toolCalls: Record<string, number> = {};
  const sessions: string[] = [];
  const terminatedSessions: string[] = [];
  const transports = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const enableJsonResponse = options.responseMode === 'json';

  async function createTransport(): Promise<WebStandardStreamableHTTPServerTransport> {
    const server = new Server(
      { name: 'tat-mcp-fixture', version: '0.0.0' },
      { capabilities: options.advertiseTools === false ? {} : { tools: {} } },
    );

    if (options.advertiseTools !== false) {
      server.setRequestHandler('tools/list', async (request) => {
        const cursor = request.params?.cursor;
        if (cursor === undefined) return { tools: TOOLS_PAGE_1, nextCursor: NEXT_CURSOR };
        if (cursor === NEXT_CURSOR) return { tools: TOOLS_PAGE_2 };
        throw new ProtocolError(-32602, `${SERVER_TEXT_MARKER}: unknown cursor`);
      });

      server.setRequestHandler('tools/call', async (request) => {
        const { name, arguments: args } = request.params;
        switch (name) {
          case 'echo':
            return {
              content: [{ type: 'text' as const, text: String(args?.message ?? '') }],
              structuredContent: { message: args?.message ?? null },
            };
          case 'increment':
            return {
              content: [{ type: 'text' as const, text: `count=${toolCalls.increment}` }],
              structuredContent: { count: toolCalls.increment },
            };
          case 'fail':
            return { content: [{ type: 'text' as const, text: 'tool reported a failure' }], isError: true };
          default:
            throw new ProtocolError(-32602, `${SERVER_TEXT_MARKER}: unknown tool`);
        }
      });
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse,
      sessionIdGenerator: options.stateful ? () => randomUUID() : undefined,
      onsessioninitialized: (sessionId) => {
        sessions.push(sessionId);
        transports.set(sessionId, transport);
      },
      onsessionclosed: (sessionId) => {
        transports.delete(sessionId);
      },
    });
    await server.connect(transport);
    return transport;
  }

  function sendJson(res: ServerResponse, status: number, body: string): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
  }

  /** Leaves the request unanswered. In SSE mode the stream is opened first, then nothing follows. */
  function stall(res: ServerResponse): void {
    if (!enableJsonResponse) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.flushHeaders();
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    const message = parseRpc(body);
    const record: RecordedRequest = {
      httpMethod: req.method ?? '',
      rpcMethod: message?.method,
      toolName: message?.method === 'tools/call' ? message.params?.name : undefined,
      headers: req.headers,
      abortedByClient: false,
    };
    requests.push(record);
    res.on('close', () => {
      if (!res.writableFinished) record.abortedByClient = true;
    });

    for (const [name, value] of Object.entries(options.requiredHeaders ?? {})) {
      if (req.headers[name.toLowerCase()] !== value) {
        sendJson(res, options.rejectStatus ?? 401, JSON.stringify({ error: `${SERVER_TEXT_MARKER}: bad credentials` }));
        return;
      }
    }

    if (record.toolName !== undefined) {
      toolCalls[record.toolName] = (toolCalls[record.toolName] ?? 0) + 1;
    }

    if (message?.method === 'initialize') {
      if (options.fault === 'initialize-stall') return stall(res);
      if (options.fault === 'initialize-bad-protocol') {
        return sendJson(res, 200, JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: '1999-01-01',
            capabilities: { tools: {} },
            serverInfo: { name: 'tat-mcp-fixture', version: '0.0.0' },
          },
        }));
      }
    }
    if (message?.method === 'tools/list') {
      if (options.fault === 'list-invalid-json') {
        return sendJson(res, 200, `{"jsonrpc":"2.0","id":${JSON.stringify(message.id)},"result": ${SERVER_TEXT_MARKER}`);
      }
      if (options.fault === 'list-invalid-result') {
        return sendJson(res, 200, JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: SERVER_TEXT_MARKER } }));
      }
    }
    if (record.toolName === 'stall') return stall(res);
    if (record.toolName === 'drop') {
      // The tool has "run" (it was counted above); the client never learns the outcome.
      stall(res);
      res.destroy();
      return;
    }
    if (req.method === 'DELETE') {
      const sessionId = req.headers['mcp-session-id'];
      if (typeof sessionId === 'string') terminatedSessions.push(sessionId);
      if (options.fault === 'delete-stall') return;
    }

    let transport: WebStandardStreamableHTTPServerTransport;
    if (options.stateful) {
      const sessionId = req.headers['mcp-session-id'];
      if (typeof sessionId === 'string') {
        const existing = transports.get(sessionId);
        if (!existing) return sendJson(res, 404, JSON.stringify({ error: `${SERVER_TEXT_MARKER}: unknown session` }));
        transport = existing;
      } else {
        transport = await createTransport();
      }
    } else {
      transport = await createTransport();
    }

    const response = await transport.handleRequest(new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: toWebHeaders(req.headers),
      body: req.method === 'POST' ? body : undefined,
    }));

    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) {
      res.end();
      return;
    }
    res.flushHeaders();
    const reader = response.body.getReader();
    res.on('close', () => { void reader.cancel().catch(() => {}); });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
    res.end();
  }

  const httpServer = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    requests,
    toolCalls,
    sessions,
    terminatedSessions,
    rpc: (method) => requests.filter((request) => request.rpcMethod === method),
    close: async () => {
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

interface RpcMessage {
  id?: string | number;
  method?: string;
  params?: { name?: string };
}

function parseRpc(body: string): RpcMessage | undefined {
  if (body === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as RpcMessage : undefined;
  } catch {
    return undefined;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function toWebHeaders(headers: IncomingHttpHeaders): Headers {
  const result = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) value.forEach((item) => result.append(name, item));
    else if (value !== undefined) result.set(name, value);
  }
  return result;
}
