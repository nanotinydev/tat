// A small, deterministic MCP server for the examples in this folder. Orders are fixed; tasks can be
// changed, live in memory, and belong to one running server. It listens on loopback only and never
// contacts another service.
//
//   node examples/mcp/server.mjs            listens on http://127.0.0.1:3917/mcp
//   PORT=4000 DEMO_TOKEN=... node ...       other port, other token
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  ProtocolError,
  Server,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';

export const DEFAULT_PORT = 3917;
/** Not a secret: a made-up value that only this demo server accepts. */
export const DEFAULT_TOKEN = 'local-demo-token';

const ORDERS = {
  'A-100': { id: 'A-100', status: 'shipped', total: 42 },
  'A-200': { id: 'A-200', status: 'pending', total: 7 },
};

const object = (properties, required) => ({ type: 'object', properties, required });
const string = { type: 'string' };
const number = { type: 'number' };
const status = { type: 'string', enum: ['open', 'done'] };

// Hints for clients. "destructive" means the tool can overwrite or remove existing data.
const reads = { readOnlyHint: true, openWorldHint: false };
const adds = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const changes = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const PAGES = {
  first: {
    tools: [
      { name: 'greet', description: 'Greets someone by name', inputSchema: object({ name: string }, ['name']), annotations: reads },
      { name: 'add', description: 'Adds two numbers', inputSchema: object({ a: number, b: number }, ['a', 'b']), annotations: reads },
    ],
    nextCursor: 'orders',
  },
  orders: {
    tools: [
      { name: 'list_orders', description: 'Lists every order', inputSchema: object({}, []), annotations: reads },
      { name: 'get_order', description: 'Reads one order', inputSchema: object({ id: string }, ['id']), annotations: reads },
      { name: 'create_task', description: 'Creates an open task', inputSchema: object({ title: string }, ['title']), annotations: adds },
      { name: 'get_task', description: 'Reads one task', inputSchema: object({ id: string }, ['id']), annotations: reads },
      { name: 'update_task', description: 'Sets the status of a task', inputSchema: object({ id: string, status }, ['id', 'status']), annotations: changes },
      { name: 'delete_task', description: 'Deletes a task', inputSchema: object({ id: string }, ['id']), annotations: changes },
    ],
  },
};

const ok = (text, structuredContent) => ({ content: [{ type: 'text', text }], structuredContent });
const toolError = (text) => ({ content: [{ type: 'text', text }], isError: true });

function callTool(tasks, name, args = {}) {
  switch (name) {
    case 'greet':
      return typeof args.name === 'string' && args.name !== ''
        ? ok(`Hello, ${args.name}!`, { greeting: `Hello, ${args.name}!` })
        : toolError('name is required');
    case 'add':
      return typeof args.a === 'number' && typeof args.b === 'number'
        ? ok(String(args.a + args.b), { sum: args.a + args.b })
        : toolError('a and b must be numbers');
    case 'list_orders':
      return ok(Object.keys(ORDERS).join(', '), { orders: Object.values(ORDERS) });
    case 'get_order':
      return Object.hasOwn(ORDERS, args.id)
        ? ok(`Order ${args.id}`, { order: ORDERS[args.id] })
        : toolError('order not found');
    case 'create_task': {
      if (typeof args.title !== 'string' || args.title === '') return toolError('title is required');
      const task = { id: `task-${randomUUID()}`, title: args.title, status: 'open' };
      tasks.set(task.id, task);
      return ok(`Created ${task.id}`, { task });
    }
    case 'get_task':
      return tasks.has(args.id) ? ok(`Task ${args.id}`, { task: tasks.get(args.id) }) : toolError('task not found');
    case 'update_task': {
      if (!tasks.has(args.id)) return toolError('task not found');
      if (!status.enum.includes(args.status)) return toolError('status must be open or done');
      const task = { ...tasks.get(args.id), status: args.status };
      tasks.set(task.id, task);
      return ok(`Updated ${task.id}`, { task });
    }
    case 'delete_task':
      return tasks.delete(args.id) ? ok(`Deleted ${args.id}`, { deleted: true }) : toolError('task not found');
    default:
      throw new ProtocolError(-32602, 'Unknown tool');
  }
}

async function createSession(sessions, tasks) {
  const server = new Server({ name: 'tat-example', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler('tools/list', async ({ params }) => {
    const page = params?.cursor ?? 'first';
    if (!Object.hasOwn(PAGES, page)) throw new ProtocolError(-32602, 'Unknown cursor');
    return PAGES[page];
  });
  server.setRequestHandler('tools/call', async ({ params }) => callTool(tasks, params.name, params.arguments));

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => { sessions.set(id, transport); },
    onsessionclosed: (id) => { sessions.delete(id); },
  });
  await server.connect(transport);
  return transport;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * Starts the server. Use port 0 for any free port. `openSessions()` is 0 once clients disconnect
 * cleanly, and `storedTasks()` is 0 once every created task was deleted.
 */
export async function startServer({ port = DEFAULT_PORT, token = DEFAULT_TOKEN } = {}) {
  const sessions = new Map();
  const tasks = new Map();

  const sendJson = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  async function handle(req, res) {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    // A plain HTTP endpoint, so one directory can show an HTTP test file next to the MCP ones.
    if (pathname === '/health') return sendJson(res, 200, { status: 'ok' });
    if (pathname !== '/mcp') return sendJson(res, 404, { error: 'not found' });
    if (req.headers.authorization !== `Bearer ${token}`) return sendJson(res, 401, { error: 'unauthorized' });

    const sessionId = req.headers['mcp-session-id'];
    const transport = sessionId === undefined ? await createSession(sessions, tasks) : sessions.get(sessionId);
    if (!transport) return sendJson(res, 404, { error: 'unknown session' });

    // The client may open an optional event stream with GET; this server has nothing to push.
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST, DELETE' });
      return res.end();
    }

    const response = await transport.handleRequest(new Request(`http://127.0.0.1${pathname}`, {
      method: req.method,
      headers: new Headers(Object.entries(req.headers).map(([name, value]) => [name, String(value)])),
      body: req.method === 'POST' ? await readBody(req) : undefined,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }

  const http = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, '127.0.0.1', resolve);
  });

  return {
    baseUrl: `http://127.0.0.1:${http.address().port}`,
    openSessions: () => sessions.size,
    storedTasks: () => tasks.size,
    close: () => new Promise((resolve) => {
      http.close(() => resolve());
      http.closeAllConnections();
    }),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await startServer({
    port: process.env.PORT ? Number(process.env.PORT) : DEFAULT_PORT,
    token: process.env.DEMO_TOKEN || DEFAULT_TOKEN,
  });
  console.log(`Example MCP server: ${server.baseUrl}/mcp (Ctrl+C to stop)`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { void server.close().then(() => process.exit(0)); });
  }
}
