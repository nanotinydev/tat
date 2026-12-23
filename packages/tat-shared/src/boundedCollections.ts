import * as z from 'zod';
import { validationMessage } from './validationMessages.js';

/**
 * Problems reported for one collection before the rest of it is left unchecked.
 *
 * Zod records an issue for every failing element, so a large invalid array costs far more memory
 * than the array itself, and past roughly 100,000 issues Zod 4 throws a RangeError instead of
 * returning them. The fix for GHSA-mrhx-c7xc-m3w5 only helps collections that declare a maximum
 * size. TAT does not limit how many suites, tests or assertions a file may have, so it limits the
 * problems reported instead: valid input of any size is still checked in full and accepted.
 */
export const MAX_COLLECTION_ISSUES = 100;

/** Problems after which an enclosing object still runs its own checks, as with Zod's own collections. */
const CONTINUABLE_CODES: ReadonlySet<string> = new Set(['custom', 'unrecognized_keys', 'too_small', 'too_big']);

/** Checks entries one by one until they run out or the limit is reached. The input is rejected either way. */
function checkEntries<K extends string | number, T>(
  entries: Iterable<[K, unknown]>,
  schema: z.ZodType<T>,
  ctx: z.RefinementCtx,
  accept: (key: K, value: T) => void,
): void {
  let issueCount = 0;
  for (const [key, value] of entries) {
    if (issueCount >= MAX_COLLECTION_ISSUES) {
      ctx.addIssue({
        code: 'custom',
        message: `Stopped after ${issueCount} problems. The remaining entries were not checked`,
        continue: true,
      });
      return;
    }
    const result = schema.safeParse(value, { error: validationMessage });
    if (result.success) {
      accept(key, result.data);
      continue;
    }
    issueCount += result.error.issues.length;
    for (const issue of result.error.issues) {
      ctx.addIssue({
        ...issue,
        input: undefined,
        path: [key, ...issue.path],
        continue: CONTINUABLE_CODES.has(issue.code),
      });
    }
  }
}

/** `z.array(element)` with a limit on reported problems. */
export function boundedArray<T>(element: z.ZodType<T>) {
  return z.array(z.unknown()).transform((items, ctx): T[] => {
    const output: T[] = [];
    checkEntries(items.entries(), element, ctx, (_index, value) => output.push(value));
    return output;
  });
}

/**
 * `z.record(z.string(), z.string())` with a limit on reported problems.
 *
 * It reads the original entries because `z.record` drops a `__proto__` key before its value can be
 * checked, which would accept files that schema.json rejects. A valid `__proto__` entry is still
 * left out of the output, so it can never set a prototype.
 */
export function boundedStringRecord() {
  return z.unknown().transform((input, ctx): Record<string, string> => {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      ctx.addIssue({ code: 'invalid_type', expected: 'record', input });
      return z.NEVER;
    }
    const output: Record<string, string> = {};
    checkEntries(Object.entries(input), z.string(), ctx, (key, value) => {
      if (key !== '__proto__') output[key] = value;
    });
    return output;
  });
}
