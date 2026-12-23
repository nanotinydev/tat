import * as z from 'zod';

/**
 * True for the objects JSON and YAML mappings produce. YAML tags can also produce native objects:
 * `!!timestamp` a Date, `!!set` a Set, `!!omap` a Map and `!!binary` a Buffer. Those are not records.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/**
 * Accepts only records, and hands them on unchanged.
 *
 * Zod 4's `z.object` accepts any object, so a Date passes where every field is optional. `z.record`
 * is stricter but drops a `__proto__` key before its value can be checked.
 */
export function recordInput() {
  return z.unknown().transform((input, ctx): Record<string, unknown> => {
    if (isRecord(input)) return input;
    ctx.addIssue({ code: 'invalid_type', expected: 'record', input });
    return z.NEVER;
  });
}
