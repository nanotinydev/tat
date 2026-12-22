import { z } from 'zod';

/**
 * Largest delay Node's timers accept. Larger values are clamped to 1ms by Node
 * (with a TimeoutOverflowWarning), which would make every request time out.
 */
export const MAX_TIMEOUT_MS = 2_147_483_647;

/** Keys starting with this prefix are reserved for users (e.g. YAML anchor holders) and are always allowed. */
export const EXTENSION_KEY_PREFIX = 'x-';

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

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

/** Reject keys that are neither part of the schema nor `x-` extension keys, so typos fail loudly. */
function rejectUnknownKeys(known: readonly string[]) {
  return (value: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    const keys = unknownKeys(value, known);
    if (keys.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.unrecognized_keys, keys });
    }
  };
}

const TimeoutSchema = z.number().int().positive().max(MAX_TIMEOUT_MS);

const testShape = {
  name: z.string(),
  // Custom message: Zod's default enum error quotes the received value, and validation errors
  // can end up in report files, so no input text is echoed (see parseDiagnostics.ts).
  method: z.enum(HTTP_METHODS, {
    errorMap: () => ({ message: `Invalid method. Expected one of: ${HTTP_METHODS.join(', ')}` }),
  }),
  url: z.string(),
  headers: z.record(z.string()).optional(),
  body: z.unknown().optional(),
  assert: z.array(z.string()).default([]),
  capture: z.record(z.string()).optional(),
  response: z.union([
    z.literal(true),
    z.object({
      status: z.literal(true).optional(),
      body: z.literal(true).optional(),
      headers: z.literal(true).optional(),
      header: z.literal(true).optional(),
    }).strict(),
  ]).optional(),
  skip: z.boolean().optional(),
  timeout: TimeoutSchema.optional(),
};

const suiteShape = {
  name: z.string(),
  tags: z.array(z.string()).optional(),
  tests: z.array(z.unknown()),
  skip: z.boolean().optional(),
};

const tatFileShape = {
  $schema: z.string().optional(),
  env: z.union([z.string(), z.record(z.string())]).optional(),
  setup: z.string().optional(),
  suites: z.array(z.unknown()),
  timeout: TimeoutSchema.optional(),
};

export const TEST_KEYS = Object.keys(testShape) as readonly string[];
export const SUITE_KEYS = Object.keys(suiteShape) as readonly string[];
export const TAT_FILE_KEYS = Object.keys(tatFileShape) as readonly string[];

export const TatTestSchema = z.object(testShape)
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(TEST_KEYS));

export const TatSuiteSchema = z.object({ ...suiteShape, tests: z.array(TatTestSchema) })
  .catchall(z.unknown())
  .superRefine(rejectUnknownKeys(SUITE_KEYS));

/**
 * Unknown top-level keys are allowed (with a warning from `validateTatFile`) because YAML
 * files commonly keep anchor definitions in a top-level helper key. Test and suite objects
 * stay strict: a typo there (e.g. `asserts`) would otherwise silently drop assertions.
 */
export const TatFileSchema = z.object({ ...tatFileShape, suites: z.array(TatSuiteSchema) })
  .catchall(z.unknown());

export type TatFile = z.infer<typeof TatFileSchema>;
export type TatSuite = z.infer<typeof TatSuiteSchema>;
export type TatTest = z.infer<typeof TatTestSchema>;

export type TatFileValidation =
  | { success: true; data: TatFile; warnings: string[] }
  | { success: false; error: string };

/** Validate already-parsed test file content. Shared by the CLI and the VS Code extension. */
export function validateTatFile(content: unknown): TatFileValidation {
  const result = TatFileSchema.safeParse(content);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    return { success: false, error: `Schema validation failed:\n${issues}` };
  }

  const warnings = unknownKeys(result.data, TAT_FILE_KEYS).map((key) => (
    `  [warn] unknown top-level key "${key}" is ignored (prefix helper keys with "${EXTENSION_KEY_PREFIX}" to silence this warning)`
  ));

  return { success: true, data: result.data, warnings };
}
