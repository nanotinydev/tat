import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
  Range: class Range {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
}));

describe('parseTestFile', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('includes the underlying parse failure details for invalid JSON', async () => {
    const { parseTestFile } = await import('../src/fileParser');

    expect(() => parseTestFile('{', 'broken.tat.json')).toThrow(/Invalid JSON in broken\.tat\.json:/);
  });

  it('preserves unsupported-format errors from the shared parser', async () => {
    const { parseTestFile } = await import('../src/fileParser');

    expect(() => parseTestFile('{}', 'broken.json')).toThrow('Unsupported file format: broken.json');
  });

  it('reports the CLI schema error for unknown test keys but still returns suites', async () => {
    const { parseTestFile } = await import('../src/fileParser');
    const yaml = [
      'suites:',
      '  - name: S',
      '    tests:',
      '      - name: T',
      '        method: GET',
      '        url: https://x.test',
      '        asserts:',
      '          - $status == 200',
    ].join('\n');

    const parsed = parseTestFile(yaml, 'typo.tat.yml');

    expect(parsed.schemaError).toMatch(/Schema validation failed[\s\S]*asserts/);
    expect(parsed.suites.map((suite) => suite.name)).toEqual(['S']);
  });

  it('has no schema error for valid files, x- keys, or unknown top-level helper keys', async () => {
    const { parseTestFile } = await import('../src/fileParser');
    const json = JSON.stringify({
      common: { a: 1 },
      'x-meta': 1,
      suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'https://x.test', 'x-owner': 'me' }] }],
    }, null, 2);

    expect(parseTestFile(json, 'ok.tat.json').schemaError).toBeUndefined();
  });

  it.each([
    ['a null suite', { suites: [null] }],
    ['a non-string suite name', { suites: [{ name: 42, tests: [] }] }],
    ['a non-array tests value', { suites: [{ name: 'S', tests: 5 }] }],
    ['a null test', { suites: [{ name: 'S', tests: [null] }] }],
    ['a non-string test name', { suites: [{ name: 'S', tests: [{ name: { x: 1 }, method: 'GET', url: 'u' }] }] }],
    ['a primitive suite', { suites: ['oops'] }],
  ])('keeps the schema error instead of throwing for %s', async (_label, content) => {
    const { parseTestFile } = await import('../src/fileParser');

    const parsed = parseTestFile(JSON.stringify(content, null, 2), 'malformed.tat.json');

    expect(parsed.schemaError).toMatch(/^Schema validation failed:/);
  });

  it('still lists the well-formed suites and tests next to malformed ones', async () => {
    const { parseTestFile } = await import('../src/fileParser');
    const content = {
      suites: [
        null,
        { name: 'Good', tests: [null, { name: 'T', method: 'GET', url: 'u' }] },
      ],
    };

    const parsed = parseTestFile(JSON.stringify(content, null, 2), 'mixed.tat.json');

    expect(parsed.schemaError).toBeDefined();
    expect(parsed.suites.map((suite) => [suite.name, suite.tests.map((test) => test.name)])).toEqual([['Good', ['T']]]);
  });

  it('returns no suites (and the schema error) when the document is not an object', async () => {
    const { parseTestFile } = await import('../src/fileParser');

    const parsed = parseTestFile('"just a string"', 'scalar.tat.json');

    expect(parsed.suites).toEqual([]);
    expect(parsed.schemaError).toMatch(/^Schema validation failed:/);
  });
});
