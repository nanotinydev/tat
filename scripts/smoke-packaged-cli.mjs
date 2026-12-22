import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tatCliDir = path.join(rootDir, 'tat-cli');
const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'tat-pack-smoke-'));
const packDir = path.join(tmpRoot, 'pack');
const installDir = path.join(tmpRoot, 'install');

function runNpm(args, options = {}) {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    throw new Error('npm_execpath is not available; cannot run npm from the smoke script.');
  }

  return execFileSync(process.execPath, [npmCli, ...args], options);
}

mkdirSync(packDir, { recursive: true });
mkdirSync(installDir, { recursive: true });

try {
  const packedName = runNpm(
    ['pack', '--silent', '--pack-destination', packDir],
    { cwd: tatCliDir, encoding: 'utf-8' },
  ).trim();

  const tarballPath = path.join(packDir, packedName);
  if (!existsSync(tarballPath)) {
    throw new Error(`Packed tarball was not created: ${tarballPath}`);
  }

  runNpm(['init', '-y'], { cwd: installDir, stdio: 'ignore' });
  // --engine-strict turns an unsatisfied "engines.node" range into an install failure, so running
  // this script on the minimum supported Node proves the published range admits that runtime.
  runNpm(['install', '--silent', '--engine-strict', tarballPath], { cwd: installDir, stdio: 'inherit' });

  const installedCli = path.join(
    installDir,
    'node_modules',
    '@nanotiny',
    'tiny-api-test',
    'dist',
    'cli.js',
  );

  if (!existsSync(installedCli)) {
    throw new Error(`Installed CLI entrypoint not found: ${installedCli}`);
  }

  const readJson = (file) => JSON.parse(readFileSync(file, 'utf-8'));
  const installedPkg = readJson(path.join(path.dirname(installedCli), '..', 'package.json'));
  const rootEngines = readJson(path.join(rootDir, 'package.json')).engines?.node;
  if (!installedPkg.engines?.node || installedPkg.engines.node !== rootEngines) {
    throw new Error(
      `Packaged CLI engines.node (${installedPkg.engines?.node}) does not match the workspace root (${rootEngines}).`,
    );
  }

  const reportedVersion = execFileSync(
    process.execPath,
    [installedCli, '--version'],
    { cwd: installDir, encoding: 'utf-8' },
  ).trim();
  if (reportedVersion !== installedPkg.version) {
    throw new Error(`Packaged CLI reported version ${reportedVersion}, expected ${installedPkg.version}.`);
  }

  // Every runtime dependency the package declares must be importable from the installed CLI's
  // own location, so code that tsup leaves external (such as the MCP SDK) works after npm install.
  const requireFromCli = createRequire(installedCli);
  for (const dependency of Object.keys(installedPkg.dependencies ?? {})) {
    let resolved;
    try {
      resolved = requireFromCli.resolve(dependency);
    } catch (error) {
      throw new Error(`Runtime dependency ${dependency} is not installed with the packaged CLI: ${error.message}`);
    }
    await import(pathToFileURL(resolved).href);
  }

  const fixturePath = path.join(installDir, 'smoke.tat.json');
  writeFileSync(
    fixturePath,
    JSON.stringify({
      suites: [
        {
          name: 'Smoke',
          tests: [
            {
              name: 'Schema only',
              method: 'GET',
              url: 'https://example.test',
              assert: ['$status == 200'],
            },
          ],
        },
      ],
    }, null, 2),
    'utf-8',
  );

  const output = execFileSync(
    process.execPath,
    [installedCli, 'validate', fixturePath],
    { cwd: installDir, encoding: 'utf-8' },
  );

  if (!output.includes('valid')) {
    throw new Error(`Packaged CLI smoke check did not report success.\n${output}`);
  }

  // An MCP test file loads the MCP executor and SDK, which ship as a separate chunk. Running one
  // against a port nothing listens on proves the packaged CLI can load and use that code: the
  // test must fail cleanly (exit 1, valid JSON), not crash on a missing module.
  const mcpFixturePath = path.join(installDir, 'smoke-mcp.tat.json');
  writeFileSync(
    mcpFixturePath,
    JSON.stringify({
      mcp: { url: 'http://127.0.0.1:9/mcp' },
      timeout: 5000,
      suites: [{ name: 'MCP smoke', tests: [{ name: 'list', method: 'tools/list' }] }],
    }, null, 2),
    'utf-8',
  );

  const mcpRun = spawnSync(
    process.execPath,
    [installedCli, 'run', mcpFixturePath, '--output', 'json'],
    { cwd: installDir, encoding: 'utf-8' },
  );
  let mcpError;
  try {
    mcpError = JSON.parse(mcpRun.stdout).suites[0].tests[0].error;
  } catch {
    mcpError = undefined;
  }
  if (mcpRun.status !== 1 || typeof mcpError !== 'string' || !mcpError.startsWith('MCP ')) {
    throw new Error(
      `Packaged CLI could not run an MCP test file (exit ${mcpRun.status}).\n${mcpRun.stdout}\n${mcpRun.stderr}`,
    );
  }

  console.log(
    `Packaged CLI smoke check passed: ${packedName} on Node ${process.version} (engines.node ${installedPkg.engines.node}, ${Object.keys(installedPkg.dependencies ?? {}).length} runtime dependencies importable, MCP test file runnable)`,
  );
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}
