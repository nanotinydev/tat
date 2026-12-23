import type * as z from 'zod';

function receivedType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value).toLowerCase();
  if (typeof value !== 'object') return typeof value;
  if (value instanceof Uint8Array) return 'binary';
  return Object.prototype.toString.call(value).slice('[object '.length, -1).toLowerCase();
}

/**
 * Wording for schema problems, passed as `{ error: validationMessage }` to every parse.
 *
 * These messages reach the console, report files, Test Explorer and the output channel, so TAT owns
 * the wording instead of inheriting Zod's defaults, which change between Zod versions. It is passed
 * per parse, never through `z.config()`: the CLI shares one Zod copy with the MCP SDK.
 *
 * A message names the expected and received *type* only, never the received value (see
 * parseDiagnostics.ts). Returning undefined falls back to Zod's default.
 */
export const validationMessage: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined) return 'Required';
      if (issue.expected === 'int') return 'Expected integer, received float';
      const expected = issue.expected === 'record' ? 'object' : issue.expected;
      return `Expected ${expected}, received ${receivedType(issue.input)}`;
    }
    case 'invalid_value':
      return `Invalid literal value, expected ${issue.values.map((value) => JSON.stringify(value)).join(' | ')}`;
    case 'unrecognized_keys':
      return `Unrecognized key(s) in object: ${issue.keys.map((key) => `'${key}'`).join(', ')}`;
    case 'too_small':
      return `Number must be ${issue.inclusive ? 'greater than or equal to' : 'greater than'} ${issue.minimum}`;
    case 'too_big':
      return `Number must be ${issue.inclusive ? 'less than or equal to' : 'less than'} ${issue.maximum}`;
    default:
      return undefined;
  }
};
