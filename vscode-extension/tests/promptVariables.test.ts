import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { findPromptVariables, formatVariablePrompt, splitPromptValues } from '../src/promptVariables';

function writeTatFile(tmpDir: string, fileName: string, data: unknown): string {
  const filePath = path.join(tmpDir, fileName);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  return filePath;
}

function writeTextFile(tmpDir: string, fileName: string, content: string): string {
  const filePath = path.join(tmpDir, fileName);
  fs.writeFileSync(filePath, content);
  return filePath;
}

describe('findPromptVariables', () => {
  let tmpDir: string | undefined;

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  it('prompts for values normally captured by earlier tests in the suite', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', {
      suites: [
        {
          name: 'Workspace flow',
          tests: [
            {
              name: 'Create workspace',
              url: 'https://api.example.test/workspaces',
              capture: { workspaceId: 'id' },
            },
            {
              name: 'Create project',
              url: 'https://api.example.test/workspaces/{{workspaceId}}/projects',
            },
          ],
        },
      ],
    });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toEqual([
      { variable: 'workspaceId', sourceTestName: 'Create workspace' },
    ]);
  });

  it('does not prompt for values already defined in env', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', {
      env: { workspaceId: 'ws-123' },
      suites: [
        {
          name: 'Workspace flow',
          tests: [
            {
              name: 'Create workspace',
              url: 'https://api.example.test/workspaces',
              capture: { workspaceId: 'id' },
            },
            {
              name: 'Create project',
              url: 'https://api.example.test/workspaces/{{workspaceId}}/projects',
            },
          ],
        },
      ],
    });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toEqual([]);
  });

  it('ignores captures from skipped earlier tests', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', {
      suites: [
        {
          name: 'Workspace flow',
          tests: [
            {
              name: 'Create workspace',
              skip: true,
              url: 'https://api.example.test/workspaces',
              capture: { workspaceId: 'id' },
            },
            {
              name: 'Create project',
              url: 'https://api.example.test/workspaces/{{workspaceId}}/projects',
            },
          ],
        },
      ],
    });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toEqual([]);
  });

  it('skips prompting entirely when setup is present', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', {
      setup: 'node setup.js',
      suites: [
        {
          name: 'Workspace flow',
          tests: [
            {
              name: 'Create project',
              url: 'https://api.example.test/workspaces/{{workspaceId}}/projects',
            },
          ],
        },
      ],
    });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toBeNull();
  });

  it('parses yaml test files when detecting prompt variables', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTextFile(tmpDir, 'sample.tat.yml', `suites:
  - name: Workspace flow
    tests:
      - name: Create workspace
        url: https://api.example.test/workspaces
        capture:
          workspaceId: id
      - name: Create project
        url: https://api.example.test/workspaces/{{workspaceId}}/projects
`);

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toEqual([
      { variable: 'workspaceId', sourceTestName: 'Create workspace' },
    ]);
  });

  it('loads variables from an external env file before prompting', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    writeTextFile(tmpDir, 'env.json', JSON.stringify({ workspaceId: 'ws-123' }));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', {
      env: './env.json',
      suites: [
        {
          name: 'Workspace flow',
          tests: [
            {
              name: 'Create workspace',
              url: 'https://api.example.test/workspaces',
              capture: { workspaceId: 'id' },
            },
            {
              name: 'Create project',
              url: 'https://api.example.test/workspaces/{{workspaceId}}/projects',
            },
          ],
        },
      ],
    });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).resolves.toEqual([]);
  });

  it('throws a clear error when the parsed test file shape is missing suites', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTatFile(tmpDir, 'sample.tat.json', { env: { token: 'abc' } });

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).rejects.toThrow(
      `Invalid test file ${filePath}: expected an object with a suites array.`,
    );
  });

  it('preserves unsupported file format errors from the shared parser', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-vars-'));
    const filePath = writeTextFile(tmpDir, 'sample.json', '{"suites":[]}');

    await expect(findPromptVariables(filePath, 'Workspace flow', 'Create project')).rejects.toThrow(
      `Unsupported file format: ${filePath}`,
    );
  });

  it('prompts for captured values used in the params of an MCP test', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-'));
    const filePath = writeTextFile(tmpDir, 'mcp.tat.yml', [
      'env:',
      '  mcpUrl: http://127.0.0.1:1/mcp',
      '  known: value',
      'mcp:',
      '  url: "{{mcpUrl}}"',
      '  headers:',
      '    Authorization: "Bearer {{known}}"',
      'suites:',
      '  - name: Tools',
      '    tests:',
      '      - name: Create',
      '        method: tools/call',
      '        params:',
      '          name: create',
      '        capture:',
      '          itemId: structuredContent.id',
      '          cursor: nextCursor',
      '      - name: Read',
      '        method: tools/call',
      '        params:',
      '          name: read',
      '          arguments:',
      '            filter:',
      '              ids: ["{{itemId}}", "{{known}}"]',
      '      - name: Page',
      '        method: tools/list',
      '        params:',
      '          cursor: "{{cursor}}"',
    ].join('\n'));

    expect(await findPromptVariables(filePath, 'Tools', 'Read')).toEqual([
      { variable: 'itemId', sourceTestName: 'Create', sensitive: true },
    ]);
    expect(await findPromptVariables(filePath, 'Tools', 'Page')).toEqual([
      { variable: 'cursor', sourceTestName: 'Create', sensitive: true },
    ]);
  });

  it('asks for MCP url and header variables that env does not define, for any run of the file', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-'));
    const filePath = writeTextFile(tmpDir, 'mcp.tat.yml', [
      'env:',
      '  defined: value',
      'mcp:',
      '  url: "{{mcpUrl}}/{{defined}}"',
      '  headers:',
      '    Authorization: "Bearer {{token}}"',
      '    X-Tenant: "{{mcpUrl}}"',
      'suites:',
      '  - name: Tools',
      '    tests:',
      '      - name: First',
      '        method: tools/list',
      '        capture:',
      '          token: nextCursor',
      '      - name: Second',
      '        method: tools/call',
      '        params:',
      '          name: "{{token}}"',
    ].join('\n'));
    const expected = [
      { variable: 'mcpUrl', mcpField: 'headers', sensitive: true },
      { variable: 'token', mcpField: 'headers', sensitive: true },
    ];

    expect(await findPromptVariables(filePath, undefined, undefined)).toEqual(expected);
    expect(await findPromptVariables(filePath, 'Tools', undefined)).toEqual(expected);
    // A capture cannot supply the connection, and the same variable is asked for only once.
    expect(await findPromptVariables(filePath, 'Tools', 'Second')).toEqual(expected);
  });

  it('marks a variable used only in the MCP url, and asks nothing when env defines everything', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-'));
    const oneTest = 'suites:\n  - name: S\n    tests:\n      - name: T\n        method: tools/list\n';
    const missing = writeTextFile(tmpDir, 'a.tat.yml', `mcp:\n  url: "{{mcpUrl}}"\n${oneTest}`);
    const defined = writeTextFile(tmpDir, 'b.tat.yml', `env:\n  mcpUrl: http://127.0.0.1:1/mcp\nmcp:\n  url: "{{mcpUrl}}"\n${oneTest}`);
    const withSetup = writeTextFile(tmpDir, 'c.tat.yml', `setup: node login.js\nmcp:\n  url: "{{mcpUrl}}"\n${oneTest}`);

    expect(await findPromptVariables(missing, undefined, undefined)).toEqual([{ variable: 'mcpUrl', mcpField: 'url', sensitive: true }]);
    expect(await findPromptVariables(defined, undefined, undefined)).toEqual([]);
    // setup may define anything, so nothing is asked.
    expect(await findPromptVariables(withSetup, undefined, undefined)).toBeNull();
  });

  it('asks for no MCP connection variables when everything selected is skipped', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-'));
    const mcp = 'mcp:\n  url: "{{mcpUrl}}"\n  headers:\n    Authorization: "Bearer {{token}}"\n';
    const allSkipped = writeTextFile(tmpDir, 'all.tat.yml', [
      mcp + 'suites:',
      '  - name: Skipped suite',
      '    skip: true',
      '    tests:',
      '      - name: Inside',
      '        method: tools/list',
      '  - name: Skipped tests',
      '    tests:',
      '      - name: Off',
      '        skip: true',
      '        method: tools/list',
    ].join('\n'));
    const partly = writeTextFile(tmpDir, 'partly.tat.yml', [
      mcp + 'suites:',
      '  - name: Skipped suite',
      '    skip: true',
      '    tests:',
      '      - name: Inside',
      '        method: tools/list',
      '  - name: Mixed',
      '    tests:',
      '      - name: Off',
      '        skip: true',
      '        method: tools/list',
      '      - name: On',
      '        method: tools/list',
    ].join('\n'));
    const empty = writeTextFile(tmpDir, 'empty.tat.yml', mcp + 'suites: []\n');
    const connection = [
      { variable: 'mcpUrl', mcpField: 'url', sensitive: true },
      { variable: 'token', mcpField: 'headers', sensitive: true },
    ];

    // File, suite and individual-test selections where nothing would run.
    expect(await findPromptVariables(allSkipped, undefined, undefined)).toEqual([]);
    expect(await findPromptVariables(allSkipped, 'Skipped suite', undefined)).toEqual([]);
    expect(await findPromptVariables(allSkipped, 'Skipped tests', undefined)).toEqual([]);
    expect(await findPromptVariables(allSkipped, 'Skipped suite', 'Inside')).toEqual([]);
    expect(await findPromptVariables(allSkipped, 'Skipped tests', 'Off')).toEqual([]);
    expect(await findPromptVariables(empty, undefined, undefined)).toEqual([]);

    // The same file shapes still ask as soon as one selected test would run.
    expect(await findPromptVariables(partly, undefined, undefined)).toEqual(connection);
    expect(await findPromptVariables(partly, 'Mixed', undefined)).toEqual(connection);
    expect(await findPromptVariables(partly, 'Mixed', 'On')).toEqual(connection);
    expect(await findPromptVariables(partly, 'Mixed', 'Off')).toEqual([]);
    expect(await findPromptVariables(partly, 'Skipped suite', undefined)).toEqual([]);
    expect(await findPromptVariables(partly, 'Skipped suite', 'Inside')).toEqual([]);
  });

  it('routes every value of an MCP file through stdin and HTTP values through arguments', () => {
    expect(splitPromptValues(
      [
        { variable: 'token', mcpField: 'headers', sensitive: true },
        { variable: 'cursor', sourceTestName: 'Create', sensitive: true },
        { variable: 'workspaceId', sourceTestName: 'Create workspace' },
        { variable: 'unanswered', sourceTestName: 'Other' },
      ],
      { token: 'SECRET', cursor: 'c1', workspaceId: 'ws-1' },
    )).toEqual({
      variables: { workspaceId: 'ws-1' },
      secretVariables: { token: 'SECRET', cursor: 'c1' },
    });
  });

  it('leaves unreadable files to the CLI for file and suite runs, and asks nothing for HTTP files', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-prompt-'));
    const broken = writeTextFile(tmpDir, 'broken.tat.json', '{');
    const http = writeTatFile(tmpDir, 'http.tat.json', {
      suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: '{{baseUrl}}/x' }] }],
    });

    expect(await findPromptVariables(broken, undefined, undefined)).toEqual([]);
    await expect(findPromptVariables(broken, 'S', 'T')).rejects.toThrow();
    expect(await findPromptVariables(http, undefined, undefined)).toEqual([]);
  });

  it('never puts stored values into the prompt text', () => {
    expect(formatVariablePrompt({ variable: 'token', mcpField: 'headers' }))
      .toBe('Enter a value for {{token}}. The MCP headers use it and env does not define it.');
    expect(formatVariablePrompt({ variable: 'mcpUrl', mcpField: 'url' }))
      .toBe('Enter a value for {{mcpUrl}}. The MCP url uses it and env does not define it.');
    expect(formatVariablePrompt({ variable: 'id', sourceTestName: 'Create' }))
      .toBe('Enter a value for {{id}}. It is normally captured by earlier test "Create".');
  });
});
