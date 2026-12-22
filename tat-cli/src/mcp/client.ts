import {
  Client,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type FetchLike,
  type ListToolsResult,
} from '@modelcontextprotocol/client';
import { isValidTimeout, MAX_TIMEOUT_MS } from '@tat/shared';
import { McpAdapterError, toMcpAdapterError, type McpOperation } from './errors.js';

/** Deadline applied to initialization and to each request unless the caller configures one. */
export const DEFAULT_MCP_TIMEOUT_MS = 30_000;

/** Upper bound on how long close() may spend on session termination before forcing teardown. */
export const MAX_MCP_CLOSE_TIMEOUT_MS = 5_000;

/**
 * How long a request may stay unanswered after its response stream ended before it is reported as
 * a lost connection. A normal response is delivered before the stream ends, so this only has to
 * cover the hand-off between the two events.
 */
const STREAM_END_GRACE_MS = 100;

/** Headers the Streamable HTTP transport owns; a caller-supplied value would be silently overridden. */
const TRANSPORT_MANAGED_HEADERS = new Set([
  'accept',
  'content-type',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
]);

const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// eslint-disable-next-line no-control-regex
const HEADER_VALUE_FORBIDDEN = /[\u0000-\u0008\u000A-\u001F\u007F]/;

export interface McpClientOptions {
  /** Fully resolved Streamable HTTP endpoint (`http:` or `https:`), with no `{{variables}}` left. */
  url: string;
  /** Fully resolved headers, sent on the initialization request and on every later request. */
  headers?: Record<string, string>;
  /** Deadline in milliseconds for initialization and for each request. Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Cancels the session: aborts whatever is in flight and makes later operations fail. */
  signal?: AbortSignal;
  /** Identity sent in the initialize request. */
  clientInfo?: { name: string; version: string };
  /** Replacement for the global `fetch`, for deterministic tests only. TLS validation is never altered here. */
  fetch?: FetchLike;
}

export interface McpRequestOptions {
  /** Overrides the session deadline for this request. */
  timeoutMs?: number;
  /** Cancels this request only. */
  signal?: AbortSignal;
}

export interface McpSessionInfo {
  /** Protocol version agreed during initialization. */
  protocolVersion: string;
  /** Server identity from the initialize result. Server-supplied text: treat as untrusted data. */
  serverInfo?: { name: string; version: string };
  /** Capabilities the server advertised. */
  capabilities: Record<string, unknown>;
  /** Whether the server assigned a session. The session ID itself is never exposed. */
  sessionAssigned: boolean;
}

export interface McpListToolsParams {
  /** Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
  cursor?: string;
}

export interface McpCallToolParams {
  name: string;
  arguments?: Record<string, unknown>;
}

interface SdkRequestOptions {
  signal: AbortSignal;
  timeout: number;
  maxTotalTimeout: number;
}

/**
 * The SDK transport, with one addition: each outgoing message is given the transport's own
 * `onRequestStreamEnd` hook, which the SDK's protocol layer does not expose per request. The hook
 * tells the adapter that a response stream ended, so a dropped stream is reported at once.
 */
class ObservedTransport extends StreamableHTTPClientTransport {
  /** Returns the stream-end handler of the operation in flight, if there is one. */
  streamEndHandler: () => (() => void) | undefined = () => undefined;

  override send(...args: Parameters<StreamableHTTPClientTransport['send']>): Promise<void> {
    const [message, options] = args;
    const onRequestStreamEnd = this.streamEndHandler();
    return super.send(message, onRequestStreamEnd ? { ...options, onRequestStreamEnd } : options);
  }
}

type State = 'idle' | 'connecting' | 'connected' | 'closed';

/**
 * One MCP session over Streamable HTTP, built on the official SDK's `Client` and
 * `StreamableHTTPClientTransport`.
 *
 * Guarantees this adapter adds on top of the SDK:
 * - every operation has a finite deadline and settles promptly on timeout or cancellation,
 *   aborting the underlying HTTP exchange instead of leaving a stalled response open;
 * - each `listTools` / `callTool` sends exactly one request and is never replayed, by the adapter
 *   or by the transport (stream reconnection is disabled);
 * - every failure is a {@link McpAdapterError} with a stable category and a message that carries
 *   no credentials, session ID, URL or response text;
 * - `close()` never throws and never waits longer than its own short deadline.
 *
 * Operations run one at a time, in call order.
 */
export class McpClient {
  private readonly url: URL;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly clientInfo: { name: string; version: string };
  private readonly baseFetch: FetchLike | undefined;
  private readonly externalSignal: AbortSignal | undefined;

  /** Aborted on close; its signal is attached to every HTTP request of the session. */
  private readonly sessionAbort = new AbortController();
  private activeSignal: AbortSignal | undefined;
  /** Cancels the operation in flight, if any. */
  private cancelActive: (() => void) | undefined;
  /** Stream-end handler of the tool operation in flight, if any. */
  private activeStreamEnd: (() => void) | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private state: State = 'idle';
  private client: Client | undefined;
  private transport: ObservedTransport | undefined;
  private closing: Promise<void> | undefined;

  constructor(options: McpClientOptions) {
    this.url = parseEndpoint(options.url);
    this.headers = validateHeaders(options.headers);
    this.timeoutMs = resolveTimeout(options.timeoutMs, DEFAULT_MCP_TIMEOUT_MS);
    this.clientInfo = options.clientInfo ?? { name: 'tat', version: __CLI_VERSION__ };
    this.baseFetch = options.fetch;
    this.externalSignal = options.signal;

    if (this.externalSignal) {
      if (this.externalSignal.aborted) {
        this.sessionAbort.abort();
      } else {
        this.externalSignal.addEventListener('abort', () => { void this.close(); }, { once: true });
      }
    }
  }

  /**
   * Opens the session: runs the MCP initialize handshake and records what was negotiated.
   * On any failure the session is torn down before the error is thrown.
   */
  async connect(options: McpRequestOptions = {}): Promise<McpSessionInfo> {
    const timeoutMs = resolveTimeout(options.timeoutMs, this.timeoutMs);

    return this.enqueue(async () => {
      if (this.externalSignal?.aborted) throw new McpAdapterError('cancelled', 'connect');
      if (this.state !== 'idle') throw new McpAdapterError('not_connected', 'connect');
      this.state = 'connecting';

      const transport = new ObservedTransport(this.url, {
        requestInit: { headers: { ...this.headers } },
        fetch: this.sessionFetch,
        // A dropped response stream must surface as a failure. Reconnecting could let a
        // tools/call that already ran appear to be in flight again.
        reconnectionOptions: {
          maxRetries: 0,
          initialReconnectionDelay: 1_000,
          maxReconnectionDelay: 1_000,
          reconnectionDelayGrowFactor: 1,
        },
      });
      const client = new Client(this.clientInfo, {
        capabilities: {},
        // The SDK logs diagnostics to `console` by default; those can quote server text.
        logger: {},
        enforceStrictCapabilities: true,
      });
      client.onerror = () => {};
      transport.streamEndHandler = () => this.activeStreamEnd;
      this.transport = transport;
      this.client = client;

      try {
        // Stream ends are not watched here: the handshake has further steps after the initialize
        // response stream ends.
        await this.withDeadline('connect', timeoutMs, options.signal, false, (signal) =>
          client.connect(transport, { signal, timeout: timeoutMs, maxTotalTimeout: timeoutMs }));

        const protocolVersion = client.getNegotiatedProtocolVersion();
        const capabilities = client.getServerCapabilities();
        if (typeof protocolVersion !== 'string' || capabilities === undefined || capabilities === null) {
          throw new McpAdapterError('invalid_response', 'connect');
        }

        const server = client.getServerVersion();
        this.state = 'connected';
        return {
          protocolVersion,
          serverInfo: server ? { name: server.name, version: server.version } : undefined,
          capabilities: capabilities as Record<string, unknown>,
          sessionAssigned: transport.sessionId !== undefined,
        };
      } catch (error) {
        await this.teardown();
        throw toMcpAdapterError(error, 'connect');
      }
    });
  }

  /**
   * Fetches one page of `tools/list`. Pagination is the caller's: pass `nextCursor` back as
   * `cursor`. The SDK validates the result shape.
   */
  async listTools(params: McpListToolsParams = {}, options: McpRequestOptions = {}): Promise<ListToolsResult> {
    if (params.cursor !== undefined && typeof params.cursor !== 'string') {
      throw new McpAdapterError('invalid_options', 'tools/list', { reason: 'cursor must be a string' });
    }
    const requestParams = params.cursor === undefined ? {} : { cursor: params.cursor };

    return this.operate('tools/list', options, (client, requestOptions) =>
      client.request({ method: 'tools/list', params: requestParams }, requestOptions));
  }

  /**
   * Sends one `tools/call`. A result with `isError: true` is returned, not thrown: it is the
   * tool's answer. The request is never sent a second time, whatever the failure.
   */
  async callTool(params: McpCallToolParams, options: McpRequestOptions = {}): Promise<CallToolResult> {
    if (typeof params?.name !== 'string' || params.name.length === 0) {
      throw new McpAdapterError('invalid_options', 'tools/call', { reason: 'tool name must be a non-empty string' });
    }
    if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
      throw new McpAdapterError('invalid_options', 'tools/call', { reason: 'tool arguments must be an object' });
    }
    const requestParams: Record<string, unknown> = { name: params.name };
    if (params.arguments !== undefined) requestParams.arguments = params.arguments;

    return this.operate('tools/call', options, (client, requestOptions) =>
      client.request({ method: 'tools/call', params: requestParams }, requestOptions));
  }

  /**
   * Ends the session: asks the server to terminate it when one was assigned, then releases every
   * stream and timer. Idempotent, never throws, and returns within {@link MAX_MCP_CLOSE_TIMEOUT_MS}
   * (or the session timeout if that is shorter) even when the server does not answer.
   */
  close(): Promise<void> {
    this.closing ??= this.teardown();
    return this.closing;
  }

  private async operate<T>(
    operation: 'tools/list' | 'tools/call',
    options: McpRequestOptions,
    send: (client: Client, requestOptions: SdkRequestOptions) => Promise<T>,
  ): Promise<T> {
    const timeoutMs = resolveTimeout(options.timeoutMs, this.timeoutMs);

    return this.enqueue(async () => {
      const client = this.client;
      if (this.state !== 'connected' || !client) throw new McpAdapterError('not_connected', operation);
      if (!isPlainObject(client.getServerCapabilities()?.tools)) {
        throw new McpAdapterError('missing_capability', operation);
      }

      try {
        return await this.withDeadline(operation, timeoutMs, options.signal, true, (signal) =>
          send(client, { signal, timeout: timeoutMs, maxTotalTimeout: timeoutMs }));
      } catch (error) {
        throw toMcpAdapterError(error, operation);
      }
    });
  }

  /**
   * Runs `run` under one AbortController that fires on the deadline, on the caller's signal and
   * when close() starts. The returned promise settles as soon as that controller aborts, without
   * waiting for the SDK to notice, and the abort also cancels the HTTP exchange (see sessionFetch).
   */
  private async withDeadline<T>(
    operation: McpOperation,
    timeoutMs: number,
    callerSignal: AbortSignal | undefined,
    watchStreamEnd: boolean,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    const cancel = (): void => controller.abort(new McpAdapterError('cancelled', operation));

    if (callerSignal?.aborted || this.sessionAbort.signal.aborted) throw new McpAdapterError('cancelled', operation);
    callerSignal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(
      () => controller.abort(new McpAdapterError('timeout', operation, { timeoutMs })),
      timeoutMs,
    );

    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });

    // With reconnection disabled, a response stream that ends without an answer can never be
    // completed. The SDK would wait for its timeout; report the lost connection straight away.
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let onStreamEnd: (() => void) | undefined;
    const streamLost = new Promise<never>((_, reject) => {
      onStreamEnd = () => {
        graceTimer ??= setTimeout(() => reject(new McpAdapterError('transport', operation)), STREAM_END_GRACE_MS);
      };
    });
    streamLost.catch(() => {});

    this.activeSignal = controller.signal;
    this.cancelActive = cancel;
    this.activeStreamEnd = watchStreamEnd ? onStreamEnd : undefined;
    try {
      const work = run(controller.signal);
      // The SDK settles its own promise later (or never, for a stalled stream); that outcome is
      // irrelevant once the deadline has decided the result.
      work.catch(() => {});
      return await Promise.race([work, aborted, streamLost]);
    } catch (error) {
      throw controller.signal.aborted ? controller.signal.reason : error;
    } finally {
      clearTimeout(timer);
      clearTimeout(graceTimer);
      callerSignal?.removeEventListener('abort', cancel);
      if (this.activeSignal === controller.signal) {
        this.activeSignal = undefined;
        this.cancelActive = undefined;
        this.activeStreamEnd = undefined;
      }
    }
  }

  /**
   * fetch used for every request of the session. It adds two abort sources to whatever signal the
   * SDK passes: the session (so close() releases every stream) and the operation in flight (so a
   * timeout or cancellation closes that operation's request or response stream immediately).
   * Requests started after the operation was aborted, such as the SDK's cancellation
   * notification, are tied to the session only. Nothing here touches TLS settings.
   */
  private readonly sessionFetch: FetchLike = (input, init) => {
    const signals: AbortSignal[] = [this.sessionAbort.signal];
    if (init?.signal) signals.push(init.signal);
    const operationSignal = this.activeSignal;
    if (operationSignal && !operationSignal.aborted) signals.push(operationSignal);

    const fetchImpl = this.baseFetch ?? globalThis.fetch;
    return fetchImpl(input, { ...init, signal: AbortSignal.any(signals) });
  };

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => {});
    return result;
  }

  private async teardown(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    const wasConnected = this.state === 'connected';
    this.state = 'closed';
    // An operation still in flight is cancelled first, so its caller is released immediately.
    this.cancelActive?.();

    try {
      if (client && transport) {
        const graceful = (async () => {
          // Session termination is a courtesy the server may refuse (405) or ignore.
          if (wasConnected && transport.sessionId !== undefined) {
            await transport.terminateSession().catch(() => {});
          }
          await client.close().catch(() => {});
        })();

        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(this.timeoutMs, MAX_MCP_CLOSE_TIMEOUT_MS));
        });
        try {
          await Promise.race([graceful.catch(() => {}), deadline]);
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      // Whatever is still open (a stalled DELETE, a response stream, a cancellation notification)
      // is cut here, so nothing outlives the session.
      this.sessionAbort.abort();
      this.client = undefined;
      this.transport = undefined;
    }
  }
}

function parseEndpoint(value: unknown): URL {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new McpAdapterError('invalid_options', 'connect', { reason: 'url must be a non-empty string' });
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new McpAdapterError('invalid_options', 'connect', { reason: 'url is not a valid absolute URL' });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new McpAdapterError('invalid_options', 'connect', { reason: 'url must use http or https' });
  }
  if (url.username !== '' || url.password !== '') {
    throw new McpAdapterError('invalid_options', 'connect', {
      reason: 'url must not contain credentials; send them in a header',
    });
  }
  return url;
}

function validateHeaders(headers: unknown): Record<string, string> {
  if (headers === undefined) return {};
  if (!isPlainObject(headers)) {
    throw new McpAdapterError('invalid_options', 'connect', { reason: 'headers must be an object of strings' });
  }

  const result: Record<string, string> = {};
  const seen = new Set<string>();
  // Only positions are reported: a misplaced secret can end up as a header name as easily as a value.
  Object.entries(headers).forEach(([name, value], index) => {
    const position = `header #${index + 1}`;
    if (!HEADER_NAME_PATTERN.test(name)) {
      throw new McpAdapterError('invalid_options', 'connect', { reason: `${position} has an invalid name` });
    }
    const lower = name.toLowerCase();
    if (TRANSPORT_MANAGED_HEADERS.has(lower)) {
      throw new McpAdapterError('invalid_options', 'connect', {
        reason: `${position} sets "${lower}", which the MCP transport manages`,
      });
    }
    if (seen.has(lower)) {
      throw new McpAdapterError('invalid_options', 'connect', {
        reason: `${position} repeats an earlier header name`,
      });
    }
    if (typeof value !== 'string' || HEADER_VALUE_FORBIDDEN.test(value)) {
      throw new McpAdapterError('invalid_options', 'connect', { reason: `${position} has an invalid value` });
    }
    seen.add(lower);
    result[name] = value;
  });
  return result;
}

function resolveTimeout(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (!isValidTimeout(value)) {
    throw new McpAdapterError('invalid_options', 'connect', {
      reason: `timeout must be an integer between 1 and ${MAX_TIMEOUT_MS} milliseconds`,
    });
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
