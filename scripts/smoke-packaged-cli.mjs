import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { runExamples } from '../examples/mcp/run.mjs';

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

  // The `tat` command a consumer types, resolved by npm from the installed package's "bin" entry.
  const binVersion = runNpm(['exec', '--offline', '--', 'tat', '--version'], { cwd: installDir, encoding: 'utf-8' }).trim();
  if (binVersion !== installedPkg.version) {
    throw new Error(`The installed tat command reported ${binVersion}, expected ${installedPkg.version}.`);
  }

  // Copy the example test files into the consumer workspace, so nothing can resolve from this
  // repository, and run HTTP and MCP tests with the installed CLI against the local example server.
  const examplesDir = path.join(installDir, 'examples');
  for (const folder of ['suites', 'failing']) {
    cpSync(path.join(rootDir, 'examples', 'mcp', folder), path.join(examplesDir, folder), { recursive: true });
  }
  await runExamples(installedCli, { examplesDir, log: (line) => console.log(`- ${line}`) });

  // The schema.json in the package must accept the same example files an editor would check with it.
  const requireFromRepo = createRequire(path.join(tatCliDir, 'package.json'));
  const Ajv = requireFromRepo('ajv').default;
  const { parse: parseYaml } = requireFromRepo('yaml');
  const installedSchema = readJson(requireFromCli.resolve('@nanotiny/tiny-api-test/schema.json'));
  const validateSchema = new Ajv({ strict: false }).compile(installedSchema);
  const examples = ['suites/health.tat.yml', 'suites/tools.tat.yml', 'suites/orders.tat.json', 'failing/failures.tat.yml'];
  for (const file of examples) {
    const content = parseYaml(readFileSync(path.join(examplesDir, file), 'utf-8'));
    if (!validateSchema(content)) {
      throw new Error(`The packaged schema.json rejects ${file}: ${JSON.stringify(validateSchema.errors)}`);
    }
    if (content.mcp && validateSchema({ ...content, mcp: { ...content.mcp, transport: 'stdio' } })) {
      throw new Error(`The packaged schema.json accepts an unsupported transport in ${file}.`);
    }
  }
  console.log('- packaged schema.json accepts every example and rejects an unsupported transport');

  console.log(
    `Packaged CLI smoke check passed: ${packedName} on Node ${process.version} (engines.node ${installedPkg.engines.node}, ${Object.keys(installedPkg.dependencies ?? {}).length} runtime dependencies importable, HTTP and MCP examples pass)`,
  );
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}
