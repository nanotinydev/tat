import { Agent, type Dispatcher } from 'undici';
import { isValidTimeout, MAX_TIMEOUT_MS } from '@tat/shared';

let insecureTlsAgent: Agent | undefined;

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface RequestOptions {
  insecureTls?: boolean;
}

export class TatRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TatRequestError';
  }
}

export async function makeRequest(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: unknown,
  timeoutMs?: number,
  options: RequestOptions = {},
): Promise<HttpResponse> {
  const requestHeaders: Record<string, string> = { ...headers };
  let requestBody: string | undefined;

  if (body !== undefined && body !== null) {
    if (typeof body === 'object') {
      requestBody = JSON.stringify(body);
      if (!requestHeaders['Content-Type'] && !requestHeaders['content-type']) {
        requestHeaders['Content-Type'] = 'application/json';
      }
    } else {
      requestBody = String(body);
    }
  }

  if (timeoutMs !== undefined && !isValidTimeout(timeoutMs)) {
    // Node clamps out-of-range timer delays to 1ms, which would abort every request immediately.
    throw new TatRequestError(`Invalid timeout ${timeoutMs}ms: expected an integer between 1 and ${MAX_TIMEOUT_MS}`);
  }

  let controller: AbortController | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  if (timeoutMs !== undefined) {
    controller = new AbortController();
    timeoutId = setTimeout(() => controller!.abort(), timeoutMs);
  }

  const dispatcher = createDispatcher(url, options);

  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: requestBody,
      signal: controller?.signal,
      ...(dispatcher ? { dispatcher } : {}),
    });
    // Read the body inside the same try so the timeout also covers a stalled body
    // and body-stream failures are reported as request errors, not crashes.
    text = await response.text();
  } catch (e) {
    if (controller?.signal.aborted || (e instanceof Error && e.name === 'AbortError')) {
      throw new TatRequestError(`Request timed out after ${timeoutMs}ms`);
    }
    throw new TatRequestError(`Network error: ${(e as Error).message}`);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }

  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    responseHeaders[key] = value;
  });

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(text);
  } catch {
    parsedBody = text;
  }

  return {
    status: response.status,
    headers: responseHeaders,
    body: parsedBody,
  };
}

function createDispatcher(url: string, options: RequestOptions): Dispatcher | undefined {
  if (!shouldDisableTlsVerification(url, options)) return undefined;

  insecureTlsAgent ??= new Agent({
    connect: {
      rejectUnauthorized: false,
    },
  });

  return insecureTlsAgent;
}

export async function closeInsecureTlsDispatcher(): Promise<void> {
  const agent = insecureTlsAgent;
  insecureTlsAgent = undefined;
  await agent?.close();
}

function shouldDisableTlsVerification(url: string, options: RequestOptions): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (options.insecureTls) return true;

  return isLocalhost(parsed.hostname);
}

function isLocalhost(hostname: string): boolean {
  const host = hostname.toLowerCase();

  return host === 'localhost'
    || host.endsWith('.localhost')
    || host === '127.0.0.1'
    || host === '[::1]'
    || host === '::1';
}
