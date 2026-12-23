import { describe, expect, it } from 'vitest';
import { MAX_COLLECTION_ISSUES, RunResultSchema, parseTatFileContent, validateTatFile, validationMessage } from '../src/index';

// Large enough that one issue per element would overflow Zod 4's call stack, yet only a few MB.
const LARGE = 200_000;

const httpFile = (test: Record<string, unknown>) => ({
  suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'u', ...test }] }],
});
const mcpFile = (test: Record<string, unknown>) => ({
  mcp: { url: 'u' },
  suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/list', ...test }] }],
});
const runResult = (suites: unknown) => ({ suites, total: 1, passed: 0, failed: 1, skipped: 0, durationMs: 1 });
const testResult = (extra: Record<string, unknown>) => ({ name: 'T', passed: false, assertions: [], durationMs: 1, ...extra });
const numbersByKey = (size: number) => Object.fromEntries(Array.from({ length: size }, (_, i) => [`k${i}`, i]));

function problems(content: unknown): string[] {
  const result = validateTatFile(content);
  if (result.success) throw new Error('expected validation to fail');
  return result.error.split('\n').slice(1);
}

describe('large invalid collections (GHSA-mrhx-c7xc-m3w5)', () => {
  it.each([
    ['HTTP assertions', () => httpFile({ assert: Array(LARGE).fill(1) })],
    ['HTTP headers', () => httpFile({ headers: numbersByKey(LARGE) })],
    ['HTTP tests', () => ({ suites: [{ name: 'S', tests: Array(LARGE).fill({}) }] })],
    ['HTTP tests with an unknown key', () => ({ suites: [{ name: 'S', tests: Array(LARGE).fill({ name: 'T', method: 'GET', url: 'u', asserts: 1 }) }] })],
    ['suites', () => ({ suites: Array(LARGE).fill(null) })],
    ['tags', () => ({ suites: [{ name: 'S', tests: [], tags: Array(LARGE).fill(1) }] })],
    ['MCP assertions', () => mcpFile({ assert: Array(LARGE).fill(1) })],
    ['MCP captures', () => mcpFile({ capture: numbersByKey(LARGE) })],
  ])('rejects %s with a bounded report', (_name, build) => {
    const lines = problems(build());

    expect(lines.length).toBeGreaterThanOrEqual(MAX_COLLECTION_ISSUES);
    expect(lines.length).toBeLessThan(MAX_COLLECTION_ISSUES * 2);
    expect(lines.at(-1)).toMatch(/: Stopped after \d+ problems\. The remaining entries were not checked$/);
  });

  it('bounds problems across nested collections', () => {
    const test = { name: 'T', method: 'GET', url: 'u', assert: Array(500).fill(1) };
    const suite = { name: 'S', tests: Array(500).fill(test) };

    expect(problems({ suites: Array(500).fill(suite) }).length).toBeLessThan(MAX_COLLECTION_ISSUES * 2);
  });

  it.each([
    ['tags', () => runResult([{ name: 'S', tests: [], tags: Array(LARGE).fill(1) }])],
    ['tests', () => runResult([{ name: 'S', tags: [], tests: Array(LARGE).fill({}) }])],
    ['captures', () => runResult([{ name: 'S', tags: [], tests: [testResult({ captures: numbersByKey(LARGE) })] }])],
  ])('bounds the CLI result contract: %s', (_name, build) => {
    const result = RunResultSchema.safeParse(build());

    expect(result.success).toBe(false);
    expect(result.error?.issues.length).toBeLessThan(MAX_COLLECTION_ISSUES * 2);
  });

  it('reports every problem when there are no more than the limit', () => {
    const lines = problems(httpFile({ assert: Array(MAX_COLLECTION_ISSUES).fill(1) }));

    expect(lines).toHaveLength(MAX_COLLECTION_ISSUES);
    expect(lines.at(-1)).toBe(`  suites.0.tests.0.assert.${MAX_COLLECTION_ISSUES - 1}: Expected string, received number`);
  });

  it('accepts large valid collections and keeps every entry', () => {
    const result = validateTatFile(httpFile({ assert: Array(LARGE).fill('$status == 200') }));

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.suites[0].tests[0].assert).toHaveLength(LARGE);
  });
});

describe('behaviour kept from the Zod 3 schemas', () => {
  it.each([
    ['a missing field', { suites: [{ tests: [] }] }, ['  suites.0.name: Required']],
    ['a null field', { suites: null }, ['  suites: Expected array, received null']],
    ['a non-object file', [], ['  : Expected object, received array']],
    ['a fractional timeout', httpFile({ timeout: 1.5 }), ['  suites.0.tests.0.timeout: Expected integer, received float']],
    ['a zero timeout', httpFile({ timeout: 0 }), ['  suites.0.tests.0.timeout: Number must be greater than 0']],
    ['a timeout above the timer range', httpFile({ timeout: 2_147_483_648 }), ['  suites.0.tests.0.timeout: Number must be less than or equal to 2147483647']],
    ['a wrong response selector', httpFile({ response: { status: true, foo: 1 } }), ["  suites.0.tests.0.response: Unrecognized key(s) in object: 'foo'"]],
    ['a wrong env', { env: { a: 1 }, suites: [] }, ['  env: Invalid input']],
    ['a wrong header value', httpFile({ headers: { a: 1 } }), ['  suites.0.tests.0.headers.a: Expected string, received number']],
  ])('words %s the same way', (_name, content, expected) => {
    expect(problems(content)).toEqual(expected);
  });

  it.each([
    ['env', (map: string) => `{"env":${map},"suites":[]}`],
    ['HTTP headers', (map: string) => `{"suites":[{"name":"S","tests":[{"name":"T","method":"GET","url":"u","headers":${map}}]}]}`],
    ['HTTP capture', (map: string) => `{"suites":[{"name":"S","tests":[{"name":"T","method":"GET","url":"u","capture":${map}}]}]}`],
    ['mcp.headers', (map: string) => `{"mcp":{"url":"u","headers":${map}},"suites":[]}`],
    ['MCP capture', (map: string) => `{"mcp":{"url":"u"},"suites":[{"name":"S","tests":[{"name":"T","method":"tools/list","capture":${map}}]}]}`],
  ])('checks a __proto__ entry in %s but never applies it', (_name, build) => {
    // JSON is also valid YAML, so the same text goes through both parsers.
    for (const file of ['a.tat.json', 'a.tat.yml']) {
      expect(validateTatFile(parseTatFileContent(file, build('{"__proto__":123}'))).success).toBe(false);
      expect(validateTatFile(parseTatFileContent(file, build('{"__proto__":{"polluted":"yes"}}'))).success).toBe(false);

      const valid = validateTatFile(parseTatFileContent(file, build('{"a":"b","__proto__":"c"}')));
      expect(valid.success).toBe(true);
      if (valid.success) expect(JSON.stringify(valid.data)).not.toContain('__proto__');
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  // Real YAML tags: the parser turns these into Date, Set, Map and Buffer objects.
  const nativeTags: [string, string][] = [
    ['!!timestamp 2026-12-23', 'date'],
    ['!!set {}', 'set'],
    ['!!set {a: null}', 'set'],
    ['!!omap []', 'map'],
    ['!!omap [{a: b}]', 'map'],
    ['!!binary ""', 'binary'],
    ['!!binary aGk=', 'binary'],
  ];
  const http = (field: string) => `suites: [{name: S, tests: [{name: T, method: GET, url: u, ${field}}]}]`;
  const mcp = (fields: string) => `mcp: {url: u}\nsuites: [{name: S, tests: [{name: T, ${fields}}]}]`;

  it.each<[string, (value: string) => string, string]>([
    ['env', (value) => `env: ${value}\nsuites: []`, 'env: Invalid input'],
    ['HTTP headers', (value) => http(`headers: ${value}`), 'suites.0.tests.0.headers: Expected object, received'],
    ['HTTP capture', (value) => http(`capture: ${value}`), 'suites.0.tests.0.capture: Expected object, received'],
    ['HTTP response', (value) => http(`response: ${value}`), 'suites.0.tests.0.response: Invalid input'],
    ['mcp', (value) => `mcp: ${value}\nsuites: []`, 'mcp: Expected object, received'],
    ['mcp.headers', (value) => `mcp: {url: u, headers: ${value}}\nsuites: []`, 'mcp.headers: Expected object, received'],
    ['MCP capture', (value) => mcp(`method: tools/list, capture: ${value}`), 'suites.0.tests.0.capture: Expected object, received'],
    ['MCP response', (value) => mcp(`method: tools/list, response: ${value}`), 'suites.0.tests.0.response: Invalid input'],
    ['tools/list params', (value) => mcp(`method: tools/list, params: ${value}`), 'suites.0.tests.0.params: Expected object, received'],
    ['tools/call params', (value) => mcp(`method: tools/call, params: ${value}`), 'suites.0.tests.0.params: Expected object, received'],
    ['tools/call arguments', (value) => mcp(`method: tools/call, params: {name: n, arguments: ${value}}`), 'suites.0.tests.0.params.arguments: Expected object, received'],
    ['a test', (value) => `suites: [{name: S, tests: [${value}]}]`, 'suites.0.tests.0: Expected object, received'],
    ['a suite', (value) => `suites: [${value}]`, 'suites.0: Expected object, received'],
    ['the file', (value) => value, ': Expected object, received'],
  ])('rejects YAML-native objects as %s', (_name, build, message) => {
    for (const [tag, type] of nativeTags) {
      const lines = problems(parseTatFileContent('a.tat.yml', build(tag)));
      expect(lines, tag).toEqual([`  ${message}${message.endsWith('received') ? ` ${type}` : ''}`]);
    }
  });

  it('accepts ordinary and explicitly tagged YAML mappings', () => {
    for (const map of ['{a: b}', '!!map {a: b}', '{}']) {
      for (const content of [`env: ${map}\nsuites: []`, http(`headers: ${map}, capture: ${map}`), mcp(`method: tools/call, params: {name: n, arguments: ${map}}, capture: ${map}`)]) {
        expect(validateTatFile(parseTatFileContent('a.tat.yml', content)).success, content).toBe(true);
      }
    }
    // Tagged values stay allowed where any value is.
    expect(validateTatFile(parseTatFileContent('a.tat.yml', http('body: !!timestamp 2026-12-23'))).success).toBe(true);
  });

  it('checks a __proto__ entry in result maps', () => {
    const captures = JSON.parse('{"__proto__":1}');
    const result = RunResultSchema.safeParse(runResult([{ name: 'S', tags: [], tests: [testResult({ captures })] }]));

    expect(result.success).toBe(false);
  });

  it('does not add an absent body and applies the assert default', () => {
    const result = validateTatFile(httpFile({}));

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.suites[0].tests[0]).toEqual({ name: 'T', method: 'GET', url: 'u', assert: [] });
  });

  it('accepts an actual operand without a value, which is how JSON output carries undefined', () => {
    const result = RunResultSchema.safeParse(runResult([{
      name: 'S',
      tags: [],
      tests: [testResult({ assertions: [{ expr: 'missing == 1', passed: false, actual: [{ operand: 'missing' }] }] })],
    }]), { error: validationMessage });

    expect(result.success).toBe(true);
  });

  it('ignores result fields added by a newer CLI', () => {
    const result = RunResultSchema.safeParse({ ...runResult([]), errors: [], future: 1 });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data).not.toHaveProperty('future');
  });
});
