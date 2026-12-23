import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import Ajv from 'ajv';
import {
  EXTENSION_KEY_PREFIX,
  HTTP_METHODS,
  MAX_TIMEOUT_MS,
  MCP_CALL_TOOL_PARAMS_KEYS,
  MCP_CONFIG_KEYS,
  MCP_LIST_TOOLS_PARAMS_KEYS,
  MCP_METHODS,
  MCP_RESPONSE_KEYS,
  MCP_TAT_FILE_KEYS,
  MCP_TEST_KEYS,
  MCP_TRANSPORTS,
  SUITE_KEYS,
  TAT_FILE_KEYS,
  TEST_KEYS,
  parseTatFileContent,
  validateTatFile,
} from '@tat/shared';

// schema.json is published for editor validation; the Zod schema in @tat/shared is what the
// CLI and the VS Code extension enforce. This test fails whenever the two drift apart.
const schemaJson = JSON.parse(
  readFileSync(fileURLToPath(new URL('../schema.json', import.meta.url)), 'utf-8'),
);
const defs = schemaJson.$defs;

const sorted = (keys: readonly string[]) => [...keys].sort();

describe('schema.json stays in sync with the Zod test-file schema', () => {
  it('chooses the file kind by the presence of a root "mcp" key', () => {
    expect(schemaJson.if).toEqual({ required: ['mcp'] });
    expect(schemaJson.then).toEqual({ $ref: '#/$defs/McpFile' });
    expect(schemaJson.else).toEqual({ $ref: '#/$defs/HttpFile' });
  });

  it.each([
    ['HttpFile', defs.HttpFile, TAT_FILE_KEYS],
    ['Suite', defs.Suite, SUITE_KEYS],
    ['Test', defs.Test, TEST_KEYS],
    ['McpFile', defs.McpFile, MCP_TAT_FILE_KEYS],
    ['McpConfig', defs.McpConfig, MCP_CONFIG_KEYS],
    ['McpSuite', defs.McpSuite, SUITE_KEYS],
    ['McpTest', defs.McpTest, MCP_TEST_KEYS],
    ['McpCallToolParams', defs.McpCallToolParams, MCP_CALL_TOOL_PARAMS_KEYS],
    ['McpListToolsParams', defs.McpListToolsParams, MCP_LIST_TOOLS_PARAMS_KEYS],
  ])('%s declares the same properties', (_name, definition, zodKeys) => {
    expect(sorted(Object.keys(definition.properties))).toEqual(sorted(zodKeys));
    expect(definition.additionalProperties).toBe(false);
    expect(definition.patternProperties).toEqual({ [`^${EXTENSION_KEY_PREFIX}`]: {} });
  });

  it('uses the same HTTP methods, MCP methods and transports', () => {
    expect(defs.Test.properties.method.enum).toEqual([...HTTP_METHODS]);
    expect(defs.McpTest.properties.method.enum).toEqual([...MCP_METHODS]);
    expect(defs.McpConfig.properties.transport.enum).toEqual([...MCP_TRANSPORTS]);
  });

  it('offers only the MCP response selectors to MCP tests', () => {
    const objectForm = defs.McpTest.properties.response.oneOf.find((option: { type: string }) => option.type === 'object');
    expect(Object.keys(objectForm.properties)).toEqual([...MCP_RESPONSE_KEYS]);
    expect(objectForm.additionalProperties).toBe(false);
  });

  it.each([
    ['HTTP file-level', defs.HttpFile.properties.timeout],
    ['HTTP per-test', defs.Test.properties.timeout],
    ['MCP file-level', defs.McpFile.properties.timeout],
    ['MCP per-test', defs.McpTest.properties.timeout],
  ])('bounds the %s timeout to the Node timer range', (_name, timeout) => {
    expect(timeout).toMatchObject({ type: 'integer', minimum: 1, maximum: MAX_TIMEOUT_MS });
  });
});

// Property-name parity cannot see conditional rules (tools/call needs a tool name, expectError
// is call-only, ...). Running both validators over the same files can.
describe('schema.json and the Zod schema accept and reject the same files', () => {
  const validateJsonSchema = new Ajv({ allErrors: true, strict: false }).compile(schemaJson);
  const fixturesDir = fileURLToPath(new URL('../../tests/contracts/fixtures', import.meta.url));

  function fixtures(...dirs: string[]): [string, unknown][] {
    return dirs.flatMap((dir) => readdirSync(join(fixturesDir, dir))
      .filter((file) => /\.tat\.(json|ya?ml)$/.test(file))
      .map((file): [string, unknown] => {
        const path = join(fixturesDir, dir, file);
        return [`${dir}/${file}`, parseTatFileContent(path, readFileSync(path, 'utf-8'))];
      }));
  }

  const valid = fixtures('mcp', 'mixed');
  const invalid = fixtures('mcp-invalid');

  it('covers both kinds of fixture', () => {
    expect(valid.length).toBeGreaterThanOrEqual(6);
    expect(invalid.length).toBeGreaterThanOrEqual(11);
  });

  it.each(valid)('both accept %s', (_name, content) => {
    expect(validateTatFile(content).success).toBe(true);
    expect(validateJsonSchema(content)).toBe(true);
  });

  it.each(invalid)('both reject %s', (_name, content) => {
    expect(validateTatFile(content).success).toBe(false);
    expect(validateJsonSchema(content)).toBe(false);
  });

  it.each([
    ['an HTTP file', { suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'u', response: { status: true } }] }] }, true],
    ['an HTTP file with MCP-only keys', { suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'u', params: {} }] }] }, false],
    ['x- keys in MCP objects', {
      mcp: { url: 'u', 'x-a': 1 },
      'x-b': 1,
      suites: [{ name: 'S', 'x-c': 1, tests: [{ name: 'T', method: 'tools/call', 'x-d': 1, params: { name: 'e', 'x-e': 1 } }] }],
    }, true],
    ['an empty tool name', { mcp: { url: 'u' }, suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/call', params: { name: '' } }] }] }, false],
    ['a tool name on tools/list', { mcp: { url: 'u' }, suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/list', params: { name: 'e' } }] }] }, false],
    ['expectError: false on tools/list', { mcp: { url: 'u' }, suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/list', expectError: false }] }] }, false],
    ['an HTTP url on an MCP test', { mcp: { url: 'u' }, suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/list', url: 'u' }] }] }, false],
    ['a non-object mcp value', { mcp: 'u', suites: [] }, false],
    ...['{"__proto__":1}', '{"__proto__":"v"}'].flatMap((map): [string, unknown, boolean][] => {
      const valid = map.includes('"v"');
      const test = (extra: string) => `"suites":[{"name":"S","tests":[{"name":"T",${extra}}]}]`;
      return [
        [`env ${map}`, JSON.parse(`{"env":${map},"suites":[]}`), valid],
        [`HTTP headers ${map}`, JSON.parse(`{${test(`"method":"GET","url":"u","headers":${map}`)}}`), valid],
        [`HTTP capture ${map}`, JSON.parse(`{${test(`"method":"GET","url":"u","capture":${map}`)}}`), valid],
        [`mcp.headers ${map}`, JSON.parse(`{"mcp":{"url":"u","headers":${map}},"suites":[]}`), valid],
        [`MCP capture ${map}`, JSON.parse(`{"mcp":{"url":"u"},${test(`"method":"tools/list","capture":${map}`)}}`), valid],
      ];
    }),
  ])('both agree on %s', (_name, content, expected) => {
    expect(validateTatFile(content).success).toBe(expected);
    expect(validateJsonSchema(content)).toBe(expected);
  });
});
