import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTestFile } from '../../vscode-extension/src/fileParser';
// @ts-expect-error plain JavaScript module without type declarations
import { EXAMPLE_FILES, runExamples } from '../../examples/mcp/run.mjs';
// @ts-expect-error plain JavaScript module without type declarations
import { startServer } from '../../examples/mcp/server.mjs';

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

  it('stop the server when a run fails', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tat-examples-'));
    try {
      // Accepts `validate`, then fails `run` and reports the server address it was given.
      const failingCli = path.join(dir, 'cli.cjs');
      writeFileSync(failingCli, `
        if (process.argv[2] === 'validate') { console.log('valid'); }
        else { console.error(process.argv.find((arg) => arg.startsWith('baseUrl='))); process.exitCode = 1; }
      `);
      const error: Error = await runExamples(failingCli).then(
        () => { throw new Error('the run should have failed'); },
        (reason: Error) => reason,
      );
      const baseUrl = /baseUrl=(http:\/\/127\.0\.0\.1:\d+)/.exec(error.message)?.[1];
      expect(baseUrl).toBeDefined();
      await expect(fetch(`${baseUrl}/health`)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  it('list every example file', () => {
    const files = ['suites', 'failing'].flatMap((folder) =>
      readdirSync(path.join(rootDir, 'examples', 'mcp', folder)).map((file) => `${folder}/${file}`));
    expect(files.sort()).toEqual(Object.keys(EXAMPLE_FILES).sort());
  });

  it('keep tasks separate per server instance', async () => {
    const servers = await Promise.all([startServer({ port: 0 }), startServer({ port: 0 })]);
    try {
      const response = await callCreateTask(servers[0].baseUrl);
      expect(response.status).toBe(200);
      expect(servers.map((server) => server.storedTasks())).toEqual([1, 0]);
    } finally {
      await Promise.all(servers.map((server) => server.close()));
    }
  });

  it.each(Object.entries(EXAMPLE_FILES))('%s is discovered by the extension without a schema error', (file, tests) => {
    const filePath = path.join(rootDir, 'examples', 'mcp', file);
    const { suites, schemaError } = parseTestFile(readFileSync(filePath, 'utf-8'), filePath);
    expect(schemaError).toBeUndefined();
    expect(suites.flatMap((suite) => suite.tests)).toHaveLength(tests);
  });
});

/** Opens a session and creates one task, leaving it stored. */
async function callCreateTask(baseUrl: string): Promise<Response> {
  const headers: Record<string, string> = {
    authorization: 'Bearer local-demo-token',
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  const post = (message: object) =>
    fetch(`${baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...message }) });
  const initialized = await post({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } },
  });
  headers['mcp-session-id'] = initialized.headers.get('mcp-session-id') ?? '';
  await post({ method: 'notifications/initialized' });
  return post({ id: 2, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'Kept' } } });
}
