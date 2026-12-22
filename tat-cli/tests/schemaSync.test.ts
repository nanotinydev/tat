import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import {
  EXTENSION_KEY_PREFIX,
  HTTP_METHODS,
  MAX_TIMEOUT_MS,
  SUITE_KEYS,
  TAT_FILE_KEYS,
  TEST_KEYS,
} from '@tat/shared';

// schema.json is published for editor validation; the Zod schema in @tat/shared is what the
// CLI and the VS Code extension enforce. This test fails whenever the two drift apart.
const schemaJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../schema.json', import.meta.url)), 'utf-8'),
);

const sorted = (keys: readonly string[]) => [...keys].sort();

describe('schema.json stays in sync with the Zod test-file schema', () => {
  it.each([
    ['root', schemaJson, TAT_FILE_KEYS],
    ['Suite', schemaJson.$defs.Suite, SUITE_KEYS],
    ['Test', schemaJson.$defs.Test, TEST_KEYS],
  ])('%s declares the same properties', (_name, definition, zodKeys) => {
    expect(sorted(Object.keys(definition.properties))).toEqual(sorted(zodKeys));
    expect(definition.additionalProperties).toBe(false);
    expect(definition.patternProperties).toEqual({ [`^${EXTENSION_KEY_PREFIX}`]: {} });
  });

  it('uses the same HTTP methods', () => {
    expect(schemaJson.$defs.Test.properties.method.enum).toEqual([...HTTP_METHODS]);
  });

  it.each([
    ['file-level', schemaJson.properties.timeout],
    ['per-test', schemaJson.$defs.Test.properties.timeout],
  ])('bounds the %s timeout to the Node timer range', (_name, timeout) => {
    expect(timeout).toMatchObject({ type: 'integer', minimum: 1, maximum: MAX_TIMEOUT_MS });
  });
});
