import * as z from 'zod';
import { boundedArray, boundedStringRecord } from './boundedCollections.js';
import { isRecord, recordInput } from './recordInput.js';
import { validationMessage } from './validationMessages.js';

/**
 * Largest delay Node's timers accept. Larger values are clamped to 1ms by Node
 * (with a TimeoutOverflowWarning), which would make every request time out.
 */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/** Keys starting with this prefix are reserved for users (e.g. YAML anchor holders) and are always allowed. */
export const EXTENSION_KEY_PREFIX = 'x-';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

/** MCP operations a test in an MCP test file can perform. */
export const MCP_METHODS = ['tools/list', 'tools/call'] as const;

/** Transports an MCP test file can name. */
export const MCP_TRANSPORTS = ['streamable-http'] as const;

export function isValidTimeout(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value > 0
    && value <= MAX_TIMEOUT_MS;
}

function isExtensionKey(key: string): boolean {
  return key.startsWith(EXTENSION_KEY_PREFIX);
}

function unknownKeys(value: Record<string, unknown>, known: readonly string[]): string[] {
  return Object.keys(value).filter((key) => !known.includes(key) && !isExtensionKey(key));
}

interface OtherMode {
  /** Keys that belong to the other kind of test file. */
  keys: readonly string[];
  /** Fixed explanation shown when one of them is used here. */
  hint: string;
}

/**
 * Reject keys that are neither part of the schema nor `x-` extension keys, so typos fail loudly.
 * A key that is valid in the other kind of test file (HTTP versus MCP) gets a message that says so.
 */
function rejectUnknownKeys(known: readonly string[], otherMode?: OtherMode) {
  return (value: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    const keys = unknownKeys(value, known);
    const misplaced = otherMode ? keys.filter((key) => otherMode.keys.includes(key)) : [];
    const unknown = keys.filter((key) => !misplaced.includes(key));

    if (misplaced.length > 0 && otherMode) {
      ctx.addIssue({
        code: 'custom',
        message: `${otherMode.hint}: ${misplaced.map((key) => `'${key}'`).join(', ')}`,
      });
    }
    if (unknown.length > 0) {
      ctx.addIssue({ code: 'unrecognized_keys', keys: unknown, input: value });
    }
  };
}

const TimeoutSchema = z.number().int().positive().max(MAX_TIMEOUT_MS);

const HTTP_ONLY_HINT = 'HTTP-only key is not allowed in an MCP test file';
const MCP_ONLY_HINT = 'MCP-only key is not allowed in an HTTP test file (add a root "mcp" object to make this an MCP test file)';

// ---------------------------------------------------------------------------------------------
// HTTP test files (no root "mcp" key)
// ---------------------------------------------------------------------------------------------

const testShape = {
  name: z.string(),
  // Custom messages: Zod's default enum error quotes the received value, and validation errors
  // can end up in report files, so no input text is echoed (see parseDiagnostics.ts).
  method: z.enum(HTTP_METHODS, {
    error: (issue) => ((MCP_METHODS as readonly unknown[]).includes(issue.input)
      ? 'MCP method used in an HTTP test file. Add a root "mcp" object to make this an MCP test file'
      : `Invalid method. Expected one of: ${HTTP_METHODS.join(', ')}`),
  }),
  url: z.string(),
  headers: boundedStringRecord().optional(),
  body: z.unknown().optional(),
  assert: boundedArray(z.string()).default([]),
  capture: boundedStringRecord().optional(),
  response: z.union([
    z.literal(true),
    recordInput().pipe(z.object({
      status: z.literal(true).optional(),
      body: z.literal(true).optional(),
      headers: z.literal(true).optional(),
      header: z.literal(true).optional(),
    }).strict()),
  ]).optional(),
  skip: z.boolean().optional(),
  timeout: TimeoutSchema.optional(),
};

const suiteShape = {
  name: z.string(),
  tags: boundedArray(z.string()).optional(),
  tests: z.array(z.unknown()),
  skip: z.boolean().optional(),
};

const tatFileShape = {
  $schema: z.string().optional(),
  env: z.union([z.string(), boundedStringRecord()]).optional(),
  setup: z.string().optional(),
  suites: z.array(z.unknown()),
  timeout: TimeoutSchema.optional(),
};

// ---------------------------------------------------------------------------------------------
// MCP test files (root "mcp" object)
// ---------------------------------------------------------------------------------------------

const mcpConfigShape = {
  transport: z.enum(MCP_TRANSPORTS, {
    error: `Unsupported MCP transport. Expected: ${MCP_TRANSPORTS.join(', ')}`,
  }).default('streamable-http'),
  url: z.string().min(1, 'MCP url must not be empty'),
  headers: boundedStringRecord().optional(),
};

const mcpListToolsParamsShape = {
  cursor: z.string().optional(),
};

const mcpCallToolParamsShape = {
  name: z.string().min(1, 'Tool name must not be empty'),
  arguments: recordInput().pipe(z.record(z.string(), z.unknown())).optional(),
};

const mcpTestShape = {
  name: z.string(),
  method: z.enum(MCP_METHODS, {
    error: (issue) => ((HTTP_METHODS as readonly unknown[]).includes(issue.input)
      ? `HTTP method used in an MCP test file. Expected one of: ${MCP_METHODS.join(', ')}`
      : `Unsupported MCP method. Expected one of: ${MCP_METHODS.join(', ')}`),
  }),
  params: z.unknown().optional(),
  expectError: z.boolean().optional(),
  assert: boundedArray(z.string()).default([]),
  capture: boundedStringRecord().optional(),
  response: z.unknown().optional(),
  skip: z.boolean().optional(),
  timeout: TimeoutSchema.optional(),
};

const mcpTatFileShape = {
  $schema: tatFileShape.$schema,
  env: tatFileShape.env,
  setup: tatFileShape.setup,
  mcp: z.unknown(),
  suites: tatFileShape.suites,
  timeout: tatFileShape.timeout,
};

export const TEST_KEYS = Object.keys(testShape) as readonly string[];
export const SUITE_KEYS = Object.keys(suiteShape) as readonly string[];
export const TAT_FILE_KEYS = Object.keys(tatFileShape) as readonly string[];
export const MCP_TEST_KEYS = Object.keys(mcpTestShape) as readonly string[];
export const MCP_CONFIG_KEYS = Object.keys(mcpConfigShape) as readonly string[];
export const MCP_LIST_TOOLS_PARAMS_KEYS = Object.keys(mcpListToolsParamsShape) as readonly string[];
export const MCP_CALL_TOOL_PARAMS_KEYS = Object.keys(mcpCallToolParamsShape) as readonly string[];
export const MCP_TAT_FILE_KEYS = Object.keys(mcpTatFileShape) as readonly string[];
/** Response selectors an MCP test may use. There is no HTTP status or header to select. */
export const MCP_RESPONSE_KEYS = ['body'] as const;

const HTTP_ONLY_TEST_KEYS = TEST_KEYS.filter((key) => !MCP_TEST_KEYS.includes(key));
const MCP_ONLY_TEST_KEYS = MCP_TEST_KEYS.filter((key) => !TEST_KEYS.includes(key));

export const TatTestSchema = recordInput().pipe(z.object(testShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(TEST_KEYS, { keys: MCP_ONLY_TEST_KEYS, hint: MCP_ONLY_HINT })));

export const TatSuiteSchema = recordInput().pipe(z.object({ ...suiteShape, tests: boundedArray(TatTestSchema) })
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(SUITE_KEYS)));

/**
 * Unknown top-level keys are allowed (with a warning from `validateTatFile`) because YAML
 * files commonly keep anchor definitions in a top-level helper key. Test and suite objects
 * stay strict: a typo there (e.g. `asserts`) would otherwise silently drop assertions.
 */
export const TatFileSchema = recordInput().pipe(z.object({ ...tatFileShape, suites: boundedArray(TatSuiteSchema) })
  .catchall(z.unknown()));

export const McpConfigSchema = recordInput().pipe(z.object(mcpConfigShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(MCP_CONFIG_KEYS)));

const McpListToolsParamsSchema = recordInput().pipe(z.object(mcpListToolsParamsShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(MCP_LIST_TOOLS_PARAMS_KEYS)));

const McpCallToolParamsSchema = recordInput().pipe(z.object(mcpCallToolParamsShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(MCP_CALL_TOOL_PARAMS_KEYS)));

const McpResponseSchema = z.union([
  z.literal(true),
  recordInput().pipe(z.object({ body: z.literal(true).optional() }).strict()),
]);

export interface McpListToolsParams {
  cursor?: string;
}

export interface McpCallToolParams {
  name: string;
  arguments?: Record<string, unknown>;
}

interface McpTestCommon {
  name: string;
  assert: string[];
  capture?: Record<string, string>;
  response?: true | { body?: true };
  skip?: boolean;
  timeout?: number;
}

export type McpTatTest =
  | (McpTestCommon & { method: 'tools/list'; params?: McpListToolsParams })
  | (McpTestCommon & { method: 'tools/call'; params: McpCallToolParams; expectError?: boolean });

/** Adds an issue for every problem a nested schema finds, under `path`, and returns its output. */
function refineNested<T>(schema: z.ZodType<T>, value: unknown, path: string, ctx: z.RefinementCtx): T | undefined {
  const result = schema.safeParse(value, { error: validationMessage });
  if (result.success) return result.data;
  for (const issue of result.error.issues) ctx.addIssue({ ...issue, input: undefined, path: [path, ...issue.path] });
  return undefined;
}

export const McpTatTestSchema = recordInput().pipe(z.object(mcpTestShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(MCP_TEST_KEYS, { keys: HTTP_ONLY_TEST_KEYS, hint: HTTP_ONLY_HINT }))
  .superRefine((test, ctx) => {
    if (test.method === 'tools/call') {
      if (test.params === undefined) {
        ctx.addIssue({ code: 'custom', path: ['params'], message: 'tools/call requires params with a tool name' });
      } else {
        refineNested(McpCallToolParamsSchema, test.params, 'params', ctx);
      }
    } else {
      if (test.params !== undefined) refineNested(McpListToolsParamsSchema, test.params, 'params', ctx);
      if (test.expectError !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['expectError'], message: 'expectError is only valid for tools/call' });
      }
    }

    if (test.response !== undefined) {
      const response = test.response;
      const httpSelectors = isRecord(response)
        ? Object.keys(response).filter((key) => key === 'status' || key === 'headers' || key === 'header')
        : [];
      if (httpSelectors.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['response'],
          message: `An MCP result has no HTTP status or headers. Use true or { body: true } (not allowed: ${httpSelectors.join(', ')})`,
        });
      } else {
        refineNested(McpResponseSchema, response, 'response', ctx);
      }
    }
  })
  // The refinements above have checked params and response against the method, so the precise
  // discriminated type is safe to hand out.
  .transform((test) => test as unknown as McpTatTest));

export const McpTatSuiteSchema = recordInput().pipe(z.object({ ...suiteShape, tests: boundedArray(McpTatTestSchema) })
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(SUITE_KEYS)));

export const McpTatFileSchema = recordInput().pipe(z.object({
  ...mcpTatFileShape,
  mcp: McpConfigSchema,
  suites: boundedArray(McpTatSuiteSchema),
}).catchall(z.unknown()));

export type HttpTatFile = z.infer<typeof TatFileSchema>;
export type McpTatFile = z.infer<typeof McpTatFileSchema>;
export type TatFile = HttpTatFile | McpTatFile;
export type TatSuite = z.infer<typeof TatSuiteSchema>;
export type McpTatSuite = z.infer<typeof McpTatSuiteSchema>;
export type TatTest = z.infer<typeof TatTestSchema>;
export type McpConfig = z.infer<typeof McpConfigSchema>;

/** A test file is an MCP test file exactly when it has a root `mcp` key. Mixed files do not exist. */
export function isMcpTatContent(content: unknown): boolean {
  return isRecord(content) && Object.prototype.hasOwnProperty.call(content, 'mcp');
}

export function isMcpTatFile(file: TatFile): file is McpTatFile {
  return isMcpTatContent(file);
}

export type TatFileValidation =
  | { success: true; data: TatFile; warnings: string[] }
  | { success: false; error: string };

/** Validate already-parsed test file content. Shared by the CLI and the VS Code extension. */
export function validateTatFile(content: unknown): TatFileValidation {
  const mcp = isMcpTatContent(content);
  const result = mcp ? McpTatFileSchema.safeParse(content, { error: validationMessage }) : TatFileSchema.safeParse(content, { error: validationMessage });
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    return { success: false, error: `Schema validation failed:\n${issues}` };
  }

  const knownKeys = mcp ? MCP_TAT_FILE_KEYS : TAT_FILE_KEYS;
  const warnings = unknownKeys(result.data, knownKeys).map((key) => (
    `  [warn] unknown top-level key "${key}" is ignored (prefix helper keys with "${EXTENSION_KEY_PREFIX}" to silence this warning)`
  ));

  return { success: true, data: result.data as TatFile, warnings };
}
