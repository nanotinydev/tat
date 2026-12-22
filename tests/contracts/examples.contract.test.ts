import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTestFile } from '../../vscode-extension/src/fileParser';
// @ts-expect-error plain JavaScript module without type declarations
import { runExamples } from '../../examples/mcp/run.mjs';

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

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('MCP examples', () => {
  it('give the documented results with the built CLI and leave no session open', async () => {
    await runExamples(path.join(rootDir, 'tat-cli', 'dist', 'cli.js'));
  }, 60000);

  it.each([
    ['suites/health.tat.yml', 1],
    ['suites/tools.tat.yml', 5],
    ['suites/orders.tat.json', 3],
    ['failing/failures.tat.yml', 4],
  ])('%s is discovered by the extension without a schema error', (file, tests) => {
    const filePath = path.join(rootDir, 'examples', 'mcp', file);
    const { suites, schemaError } = parseTestFile(readFileSync(filePath, 'utf-8'), filePath);
    expect(schemaError).toBeUndefined();
    expect(suites.flatMap((suite) => suite.tests)).toHaveLength(tests);
  });
});
