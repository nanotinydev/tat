import {
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  UnauthorizedError,
  UnsupportedProtocolVersionError,
} from '@modelcontextprotocol/client';

/**
 * Stable categories for MCP adapter failures. Callers branch on `category`, never on message text.
 *
 * - `invalid_options`      the endpoint, headers or timeout passed to the adapter are unusable
 * - `not_connected`        an operation was attempted before connect() or after close()
 * - `timeout`              the initialization or request deadline elapsed
 * - `cancelled`            the caller's AbortSignal fired, or close() interrupted the operation
 * - `unreachable`          no connection could be established (DNS, refused, TLS, reset during connect)
 * - `unauthorized`         the endpoint answered 401 or 403
 * - `http_error`           the endpoint answered another non-success HTTP status
 * - `unsupported_protocol` the server offered no protocol version this client supports
 * - `missing_capability`   the server did not advertise the capability the operation needs
 * - `invalid_response`     the server's response was not a valid MCP message or result
 * - `protocol_error`       the server answered with a JSON-RPC error
 * - `transport`            the connection failed after it was established (an operation may or may not have run)
 */
export type McpErrorCategory =
  | 'invalid_options'
  | 'not_connected'
  | 'timeout'
  | 'cancelled'
  | 'unreachable'
  | 'unauthorized'
  | 'http_error'
  | 'unsupported_protocol'
  | 'missing_capability'
  | 'invalid_response'
  | 'protocol_error'
  | 'transport';

export type McpOperation = 'connect' | 'tools/list' | 'tools/call' | 'close';

export interface McpErrorDetails {
  /** HTTP status of the failing response, when there was one. */
  httpStatus?: number;
  /** JSON-RPC error code, for `protocol_error`. */
  rpcCode?: number;
  /** Node/undici error code such as `ECONNREFUSED`, when one was reported. */
  networkCode?: string;
  /** Deadline that elapsed, for `timeout`. */
  timeoutMs?: number;
  /** Extra fixed wording for `invalid_options`; must never contain caller-supplied values. */
  reason?: string;
}

/**
 * The only error type the MCP adapter throws.
 *
 * Messages are assembled from fixed wording plus the category, operation and the numeric or
 * enum-like details above. They never contain SDK error text, response bodies, header values,
 * session IDs or the endpoint URL, and the SDK error is deliberately not attached as `cause`,
 * because those can carry credentials or response snippets.
 */
export class McpAdapterError extends Error {
  readonly category: McpErrorCategory;
  readonly operation: McpOperation;
  readonly httpStatus?: number;
  readonly rpcCode?: number;
  readonly networkCode?: string;
  readonly timeoutMs?: number;

  constructor(category: McpErrorCategory, operation: McpOperation, details: McpErrorDetails = {}) {
    super(describe(category, operation, details));
    this.name = 'McpAdapterError';
    this.category = category;
    this.operation = operation;
    this.httpStatus = details.httpStatus;
    this.rpcCode = details.rpcCode;
    this.networkCode = details.networkCode;
    this.timeoutMs = details.timeoutMs;
  }
}

const OPERATION_LABEL: Record<McpOperation, string> = {
  connect: 'MCP initialization',
  'tools/list': 'MCP tools/list',
  'tools/call': 'MCP tools/call',
  close: 'MCP session close',
};

function describe(category: McpErrorCategory, operation: McpOperation, details: McpErrorDetails): string {
  const op = OPERATION_LABEL[operation];
  const network = details.networkCode ? ` (${details.networkCode})` : '';

  switch (category) {
    case 'invalid_options':
      return `Invalid MCP client options: ${details.reason ?? 'unusable value'}`;
    case 'not_connected':
      return `${op} failed: the MCP session is not connected`;
    case 'timeout':
      return `${op} timed out${details.timeoutMs !== undefined ? ` after ${details.timeoutMs}ms` : ''}`;
    case 'cancelled':
      return `${op} was cancelled`;
    case 'unreachable':
      return `${op} failed: the MCP endpoint could not be reached${network}`;
    case 'unauthorized':
      return `${op} failed: the MCP endpoint rejected the credentials`
        + (details.httpStatus !== undefined ? ` (HTTP ${details.httpStatus})` : '');
    case 'http_error':
      return `${op} failed: the MCP endpoint answered`
        + (details.httpStatus !== undefined ? ` HTTP ${details.httpStatus}` : ' with an HTTP error');
    case 'unsupported_protocol':
      return `${op} failed: the server does not support an MCP protocol version this client supports`;
    case 'missing_capability':
      return `${op} failed: the server does not advertise the tools capability`;
    case 'invalid_response':
      return `${op} failed: the server sent an invalid MCP response`;
    case 'protocol_error':
      return `${op} failed: the server returned`
        + (details.rpcCode !== undefined ? ` JSON-RPC error ${details.rpcCode}` : ' a JSON-RPC error');
    case 'transport':
      return `${op} failed: the connection to the MCP endpoint was lost${network}`;
  }
}

const NETWORK_CODE_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;
const MAX_CAUSE_DEPTH = 5;

/** Finds an enum-like error code (`ECONNREFUSED`, `CERT_HAS_EXPIRED`, …) on the error or its causes. */
function findNetworkCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== null && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && NETWORK_CODE_PATTERN.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function isNetworkFailure(error: unknown): boolean {
  if (findNetworkCode(error) !== undefined) return true;
  // fetch() rejects with a TypeError ("fetch failed") for every network-level failure.
  return error instanceof TypeError;
}

function isMalformedResult(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  const name = error instanceof Error ? error.name : '';
  return name === 'ZodError' || name === '$ZodError';
}

const SDK_CODE_CATEGORY: Partial<Record<SdkErrorCode, McpErrorCategory>> = {
  [SdkErrorCode.RequestTimeout]: 'timeout',
  [SdkErrorCode.CapabilityNotSupported]: 'missing_capability',
  [SdkErrorCode.InvalidResult]: 'invalid_response',
  [SdkErrorCode.UnsupportedResultType]: 'invalid_response',
  [SdkErrorCode.ClientHttpUnexpectedContent]: 'invalid_response',
  [SdkErrorCode.EraNegotiationFailed]: 'unsupported_protocol',
  [SdkErrorCode.MethodNotSupportedByProtocolVersion]: 'unsupported_protocol',
  [SdkErrorCode.NotConnected]: 'transport',
  [SdkErrorCode.ConnectionClosed]: 'transport',
  [SdkErrorCode.SendFailed]: 'transport',
};

/**
 * Converts anything thrown by the SDK, fetch or the runtime into a safe {@link McpAdapterError}.
 * Only the error's type, codes and HTTP status are used; its message is never copied into the result.
 */
export function toMcpAdapterError(error: unknown, operation: McpOperation): McpAdapterError {
  if (error instanceof McpAdapterError) return error;

  if (error instanceof UnauthorizedError) {
    return new McpAdapterError('unauthorized', operation, { httpStatus: 401 });
  }

  if (error instanceof SdkHttpError) {
    const httpStatus = Number.isInteger(error.status) ? error.status : undefined;
    const category = httpStatus === 401 || httpStatus === 403 ? 'unauthorized' : 'http_error';
    return new McpAdapterError(category, operation, { httpStatus });
  }

  if (error instanceof SdkError) {
    return new McpAdapterError(SDK_CODE_CATEGORY[error.code] ?? 'transport', operation);
  }

  if (error instanceof UnsupportedProtocolVersionError) {
    return new McpAdapterError('unsupported_protocol', operation);
  }

  if (error instanceof ProtocolError) {
    const rpcCode = Number.isInteger(error.code) ? error.code : undefined;
    return new McpAdapterError('protocol_error', operation, { rpcCode });
  }

  if (isMalformedResult(error)) {
    return new McpAdapterError('invalid_response', operation);
  }

  if (isNetworkFailure(error)) {
    // Before the handshake completes nothing has run on the server, so the endpoint is simply
    // unreachable. Afterwards the same failure is ambiguous: the request may have been processed.
    const category = operation === 'connect' ? 'unreachable' : 'transport';
    return new McpAdapterError(category, operation, { networkCode: findNetworkCode(error) });
  }

  if (operation === 'connect') {
    // SDK 2.6.0 reports a server that answers initialize with a protocol version outside the
    // supported list as a plain Error. Its wording is matched (never copied) to tell that apart
    // from any other malformed handshake; tests/mcp pins this against the real SDK.
    const unsupported = error instanceof Error && /protocol version is not supported/i.test(error.message);
    return new McpAdapterError(unsupported ? 'unsupported_protocol' : 'invalid_response', operation);
  }

  return new McpAdapterError('transport', operation);
}
