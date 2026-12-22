import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const spawnMock = vi.fn();
const execSyncMock = vi.fn();
const execFileMock = vi.fn();

vi.mock('child_process', () => ({
  spawn: spawnMock,
  execSync: execSyncMock,
  execFile: execFileMock,
}));

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
  kill = vi.fn(() => true);
}

describe('startRunFile', () => {
  beforeEach(() => {
    spawnMock.mockReset();
    execSyncMock.mockReset();
    execFileMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves with parsed JSON output when the child exits successfully', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/sample.tat.json', [], {});

    child.stdout.emit('data', Buffer.from('{"passed":1,"failed":0,"skipped":0,"total":1,"durationMs":5,"suites":[]}'));
    child.emit('close', 0);

    await expect(handle.result).resolves.toEqual({
      rawOutput: '{"passed":1,"failed":0,"skipped":0,"total":1,"durationMs":5,"suites":[]}',
      result: {
        passed: 1,
        failed: 0,
        skipped: 0,
        total: 1,
        durationMs: 5,
        suites: [],
      },
    });
  });

  it('passes --insecure to tat run when insecure TLS is enabled', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/sample.tat.json', [], { insecureTls: true });

    const [, args] = spawnMock.mock.calls[0] as [string, string[], object];
    expect(args.map((arg) => arg.replaceAll('"', ''))).toContain('--insecure');

    child.stdout.emit('data', Buffer.from('{"passed":1,"failed":0,"skipped":0,"total":1,"durationMs":5,"suites":[]}'));
    child.emit('close', 0);
    await expect(handle.result).resolves.toBeDefined();
  });

  it('rejects quickly on cancellation and attempts to kill the child process', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { TatRunCancelledError, startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/sample.tat.json', [], {});
    handle.cancel();

    await expect(handle.result).rejects.toBeInstanceOf(TatRunCancelledError);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('redacts variable values from diagnostic command output', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/sample.tat.json', [], {
      variables: {
        apiKey: 'secret-token',
        username: 'alice',
      },
    });

    child.stdout.emit('data', Buffer.from('{"failed":"nope"}'));
    child.emit('close', 1);

    await expect(handle.result).rejects.toThrow(/--variables apiKey=\*\*\* --variables username=\*\*\*/);
    await expect(handle.result).rejects.not.toThrow('secret-token');
    await expect(handle.result).rejects.not.toThrow('alice');
  });

  it('sends secret variables through stdin, never in the process arguments or diagnostics', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/mcp.tat.yml', [], {
      variables: { plain: 'visible' },
      secretVariables: { mcpToken: 'BEARER-SECRET-VALUE', mcpUrl: 'https://secret-host.example/mcp' },
    });

    const [bin, args] = spawnMock.mock.calls[0] as [string, string[], object];
    const commandLine = [bin, ...args].join(' ');
    expect(commandLine).not.toContain('BEARER-SECRET-VALUE');
    expect(commandLine).not.toContain('secret-host.example');
    expect(commandLine).not.toContain('mcpToken');
    expect(args.map((arg) => arg.replaceAll('"', ''))).toContain('--variables-stdin');
    expect(commandLine).toContain('plain=visible');

    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    expect(JSON.parse(child.stdin.end.mock.calls[0][0] as string)).toEqual({
      mcpToken: 'BEARER-SECRET-VALUE',
      mcpUrl: 'https://secret-host.example/mcp',
    });

    // A failed parse prints the command for diagnosis: it must not carry the secrets either.
    child.stdout.emit('data', Buffer.from('{"failed":"nope"}'));
    child.emit('close', 1);
    await expect(handle.result).rejects.toThrow(/--variables-stdin/);
    await expect(handle.result).rejects.not.toThrow('BEARER-SECRET-VALUE');
    await expect(handle.result).rejects.not.toThrow('secret-host.example');
  });

  it('closes stdin without the stdin flag when there are no secret variables', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/sample.tat.json', [], { variables: { id: '1' }, secretVariables: {} });

    const [, args] = spawnMock.mock.calls[0] as [string, string[], object];
    expect(args.join(' ')).not.toContain('--variables-stdin');
    expect(child.stdin.end).toHaveBeenCalledWith(undefined);

    child.stdout.emit('data', Buffer.from('{"passed":1,"failed":0,"skipped":0,"total":1,"durationMs":5,"suites":[]}'));
    child.emit('close', 0);
    await expect(handle.result).resolves.toBeDefined();
  });

  it('explains an old CLI that lacks --variables-stdin instead of falling back to arguments', async () => {
    const child = new FakeChildProcess();
    spawnMock.mockReturnValue(child);
    execSyncMock.mockImplementation(() => {
      throw new Error('tat not on PATH');
    });

    const { startRunFile } = await import('../src/tatRunner');
    const handle = startRunFile('/workspace/mcp.tat.yml', [], { secretVariables: { mcpToken: 'BEARER-SECRET-VALUE' } });

    child.stderr.emit('data', Buffer.from("error: unknown option '--variables-stdin'\n"));
    child.emit('close', 1);

    await expect(handle.result).rejects.toThrow(/too old to receive MCP variables safely/);
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});

describe('resolveTatBinary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects a built tat-cli in the repo root workspace', async () => {
    const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tat-workspace-'));
    const builtCli = path.join(workspaceDir, 'tat-cli', 'dist', 'cli.js');
    try {
      fs.mkdirSync(path.dirname(builtCli), { recursive: true });
      fs.writeFileSync(builtCli, '');
      execSyncMock.mockImplementation(() => {
        throw new Error('tat not on PATH');
      });

      const { resolveTatBinary } = await import('../src/tatRunner');

      expect(resolveTatBinary([workspaceDir])).toEqual({
        bin: 'node',
        args: [builtCli],
      });
    } finally {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
  });
});
