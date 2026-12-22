import { buildResultContext, runAssertions } from '../asserter.js';
import { runCaptures } from '../capturer.js';
import { ConfigurationError, type ExecutedTest, type TestExecutor } from '../execution.js';
import { interpolate, interpolateDeep } from '../interpolate.js';
import type { McpConfig, McpTest, TestResult } from '../types.js';
import { mcpConfigVarRefs } from '../variables.js';
import { DEFAULT_MCP_TIMEOUT_MS, McpClient, type McpClientOptions } from './client.js';
import { McpAdapterError } from './errors.js';

/** The parts of {@link McpClient} the executor uses; tests substitute a fake. */
export type McpSession = Pick<McpClient, 'connect' | 'listTools' | 'callTool' | 'close'>;

export interface McpExecutorOptions {
  /** Timeout from `--timeout` or the file, applied to initialization and to tests without their own. */
  timeoutMs?: number;
  /** Creates the session. Defaults to the real adapter. */
  createSession?: (options: McpClientOptions) => McpSession;
}

export const TOOL_ERROR_MESSAGE =
  'Tool returned an error result (isError: true). Set "expectError": true if this is expected, or "response": true to see the result.';
export const EXPECTED_TOOL_ERROR_MESSAGE =
  'Expected a tool error (expectError: true) but the tool returned a normal result.';

/**
 * Executor for an MCP test file.
 *
 * One session serves the whole file run. It is opened lazily by the first test that actually
 * runs, so a run with nothing to execute never contacts the server, and it is never reopened: if
 * initialization fails, every remaining test fails with that same error. The endpoint URL and
 * headers are resolved once from file-level variables; captures never change them.
 */
export function createMcpExecutor(config: McpConfig, options: McpExecutorOptions = {}): TestExecutor<McpTest> {
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
  const createSession = options.createSession ?? ((clientOptions: McpClientOptions) => new McpClient(clientOptions));

  let session: McpSession | undefined;
  let connecting: Promise<string | undefined> | undefined;

  function connectOnce(current: McpSession): Promise<string | undefined> {
    connecting ??= current.connect().then(
      () => undefined,
      (error: unknown) => failureMessage(error),
    );
    return connecting;
  }

  return {
    prepare(fileVars) {
      // Own properties only, as interpolation does: `in` would accept inherited names such as
      // "constructor" and let an unresolved "{{constructor}}" reach the server.
      const missing = [...new Set(mcpConfigVarRefs(config))].filter((ref) => !Object.hasOwn(fileVars, ref));
      if (missing.length > 0) {
        const refs = missing.map((ref) => `"{{${ref}}}"`).join(', ');
        const flags = missing.map((ref) => `--variables ${ref}=<value>`).join(' ');
        throw new ConfigurationError(
          `MCP configuration requires ${refs}, which ${missing.length === 1 ? 'is' : 'are'} not defined in env, setup or --variables. `
          + `The MCP url and headers cannot use captured values. Define ${missing.length === 1 ? 'it' : 'them'} or pass ${flags}.`,
        );
      }

      const url = interpolate(config.url, fileVars);
      const headers = config.headers
        ? (interpolateDeep(config.headers, fileVars) as Record<string, string>)
        : undefined;

      try {
        session = createSession({ url, headers, timeoutMs: defaultTimeoutMs });
      } catch (error) {
        // The adapter's option errors never repeat the URL or header values.
        if (error instanceof McpAdapterError) throw new ConfigurationError(error.message);
        throw error;
      }
    },

    async execute(test, vars): Promise<ExecutedTest> {
      if (!session) throw new Error('MCP executor was not prepared before a test ran.');

      const connectError = await connectOnce(session);
      if (connectError !== undefined) {
        return { result: failed(test, 0, connectError), captures: {} };
      }

      const timeoutMs = test.timeout ?? defaultTimeoutMs;
      const start = Date.now();
      let body: Record<string, unknown>;
      try {
        body = test.method === 'tools/call'
          ? await session.callTool(interpolateDeep(test.params, vars) as McpTest['params'] & { name: string }, { timeoutMs })
          : await session.listTools(interpolateDeep(test.params ?? {}, vars) as { cursor?: string }, { timeoutMs });
      } catch (error) {
        if (!(error instanceof McpAdapterError)) throw error;
        return { result: failed(test, Date.now() - start, error.message), captures: {} };
      }

      const durationMs = Date.now() - start;
      // The raw MCP result is the body. There is no HTTP status or header to offer.
      const context = buildResultContext(body, {}, durationMs);
      const assertions = runAssertions(context, test.assert);
      const captures = test.capture ? runCaptures(context, test.capture) : {};

      let error: string | undefined;
      if (test.method === 'tools/call') {
        const toolFailed = body.isError === true;
        if (toolFailed && !test.expectError) error = TOOL_ERROR_MESSAGE;
        if (!toolFailed && test.expectError) error = EXPECTED_TOOL_ERROR_MESSAGE;
      }

      const showBody = test.response === true || (typeof test.response === 'object' && test.response.body === true);
      const result: TestResult = {
        name: test.name,
        passed: error === undefined && assertions.every((assertion) => assertion.passed),
        assertions,
        durationMs,
        ...(error !== undefined ? { error } : {}),
        ...(Object.keys(captures).length > 0 ? { captures } : {}),
        ...(showBody ? { responseBody: body } : {}),
      };
      return { result, captures };
    },

    async close() {
      await session?.close();
    },
  };
}

function failed(test: McpTest, durationMs: number, error: string): TestResult {
  return { name: test.name, passed: false, assertions: [], durationMs, error };
}

function failureMessage(error: unknown): string {
  if (error instanceof McpAdapterError) return error.message;
  throw error;
}
