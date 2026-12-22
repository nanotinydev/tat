// Runs the MCP examples end to end: starts the local server on a free port, runs the CLI against
// it, checks every documented result, and always stops the server.
//
//   npm run examples:mcp                    uses the CLI built in this repository
//   node examples/mcp/run.mjs <cli.js>      uses another CLI, such as an installed package
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// Dummy credential for the local server. Unique, so a leak into any output is easy to detect.
const TOKEN = 'example-run-token-5f1c';
const PASSING = 9;
const FAILING = 4;

function runCli(cliPath, args, { cwd, input }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      timeout: 30000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function check(condition, message, run) {
  if (!condition) throw new Error(`${message}\nexit ${run.status}\n${run.stdout}\n${run.stderr}`);
}

/** Runs every example with `cliPath`. `examplesDir` may be a copy of this folder elsewhere. */
export async function runExamples(cliPath, { examplesDir = here, log = () => {} } = {}) {
  const server = await startServer({ port: 0, token: TOKEN });
  try {
    const cwd = examplesDir;
    const args = ['--variables', `baseUrl=${server.baseUrl}`, '--variables-stdin'];
    const input = JSON.stringify({ token: TOKEN });
    const tat = async (...argv) => {
      const result = await runCli(cliPath, argv, { cwd, input: argv.includes('--variables-stdin') ? input : undefined });
      check(!`${result.stdout}${result.stderr}`.includes(TOKEN), 'The token leaked into the output.', result);
      return result;
    };

    for (const file of ['suites/health.tat.yml', 'suites/tools.tat.yml', 'suites/orders.tat.json', 'failing/failures.tat.yml']) {
      const result = await tat('validate', file);
      check(result.status === 0 && result.stdout.includes('valid'), `${file} should be valid.`, result);
    }
    log('validate: all files valid, no connection needed');

    const passing = await tat('run', 'suites', ...args, '--output', 'json');
    check(passing.status === 0, 'examples/mcp/suites should pass.', passing);
    const report = JSON.parse(passing.stdout);
    check(report.total === PASSING && report.passed === PASSING, `Expected ${PASSING} passing tests.`, passing);
    log(`run suites: ${report.passed} passed (HTTP and MCP, YAML and JSON), exit 0`);

    const junit = await tat('run', 'suites/tools.tat.yml', ...args, '--output', 'junit');
    check(junit.status === 0 && junit.stdout.includes('<testsuites'), 'The JUnit report should be produced.', junit);
    log('run suites/tools.tat.yml --output junit: exit 0');

    const failing = await tat('run', 'failing', ...args, '--output', 'json');
    check(failing.status === 1, 'examples/mcp/failing should exit 1.', failing);
    const failures = JSON.parse(failing.stdout);
    check(failures.total === FAILING && failures.failed === FAILING, `Expected ${FAILING} failing tests.`, failing);
    log(`run failing: ${failures.failed} failed as documented, exit 1`);

    const noToken = await tat('run', 'suites/tools.tat.yml', '--variables', `baseUrl=${server.baseUrl}`);
    check(noToken.status === 2, 'A missing token should be a configuration error (exit 2).', noToken);
    log('run without a token: configuration error, exit 2');

    if (server.openSessions() !== 0) throw new Error(`${server.openSessions()} MCP session(s) were left open.`);
    log('every MCP session was closed');
  } finally {
    await server.close();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cliPath = path.resolve(process.argv[2] ?? path.join(here, '..', '..', 'tat-cli', 'dist', 'cli.js'));
  if (!existsSync(cliPath)) {
    console.error(`CLI not found: ${cliPath}\nBuild it first: npm --prefix tat-cli run build`);
    process.exit(2);
  }
  await runExamples(cliPath, { log: (line) => console.log(`- ${line}`) });
  console.log('MCP examples passed; example server stopped.');
}
