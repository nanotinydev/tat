import { Command } from 'commander';
import { writeFile, stat, readdir } from 'fs/promises';
import { dirname, resolve, relative, join } from 'path';
import { realpathSync } from 'fs';
import { fileURLToPath } from 'url';
import { loadAndValidate, resolveEnv, runSetup, filterSuites, run, warnUndefinedVars, NoTestsMatchedError, MissingVariablesError } from './runner.js';
import { isMcpTatFile, isValidTimeout, MAX_TIMEOUT_MS } from '@tat/shared';
import { ConfigurationError, type TestExecutor } from './execution.js';
import { isTatFile } from './fileFormat.js';
import { report, multiReport, liveTestResult, liveSuiteHeader, liveSummary, liveFileHeader, multiLiveSummary } from './reporter.js';
import type { OutputFormat } from './reporter.js';
import type { AnyTest, RunResult, FileRunResult, FileRunError, MultiRunResult, Suite } from './types.js';

const program = new Command();

program
  .name('tat')
  .description('Tiny API Test — JSON/YAML-driven API and MCP server testing CLI')
  .version(__CLI_VERSION__);

export interface RunCommandOptions {
  tag?: string;
  suite?: string;
  test?: string;
  variables?: string[];
  /** Read further variables as one JSON object from stdin (`--variables-stdin`). */
  variablesStdin?: boolean;
  /** The parsed `--variables-stdin` object. Set by `runCommand`; not a CLI flag. */
  stdinVariables?: Record<string, string>;
  output: string;
  out?: string;
  bail?: boolean;
  envCmd?: string;
  timeout?: number;
  insecure?: boolean;
}

/**
 * A problem with one test file's configuration (unreadable/invalid file, env, setup, missing
 * variables). Directory runs report these per file and continue; anything else is unexpected
 * and still aborts the run.
 */
export class FileConfigError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'FileConfigError';
  }
}

const IGNORED_DIRECTORIES = new Set(['node_modules', '.git']);

/**
 * Recursively discover all *.tat.json / *.tat.yml / *.tat.yaml files in a directory,
 * skipping node_modules and .git. Returns absolute paths sorted alphabetically.
 */
export async function discoverTestFiles(dirPath: string): Promise<string[]> {
  const absDir = resolve(dirPath);
  const tatFiles: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) await walk(fullPath);
      } else if (isTatFile(entry.name)) {
        tatFiles.push(fullPath);
      }
    }
  }

  await walk(absDir);
  return tatFiles.sort();
}

const OUTPUT_FORMATS: readonly OutputFormat[] = ['console', 'json', 'junit'];

function validateRunOptions(opts: RunCommandOptions): void {
  if (opts.test && !opts.suite) {
    throw new Error('--test requires --suite');
  }

  if (!OUTPUT_FORMATS.includes(opts.output as OutputFormat)) {
    throw new Error(`Invalid --output "${opts.output}". Expected one of: ${OUTPUT_FORMATS.join(', ')}.`);
  }

  if (opts.timeout !== undefined && !isValidTimeout(opts.timeout)) {
    throw new Error(`Invalid --timeout. Expected an integer number of milliseconds between 1 and ${MAX_TIMEOUT_MS}.`);
  }

  // Malformed --variables apply to every file, so fail once up front rather than per file.
  parseManualVariables(opts.variables, opts.stdinVariables);
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    const s = await stat(path);
    return s.isDirectory();
  } catch {
    return false;
  }
}

/** Upper bound for `--variables-stdin` input; variables are short strings, not payloads. */
export const MAX_STDIN_VARIABLES_BYTES = 1024 * 1024;

const STDIN_VARIABLES_FORMAT = 'Expected one JSON object whose values are all strings, for example {"token":"..."}.';

/**
 * Parses `--variables-stdin` input. The messages never repeat any part of the input, because
 * this channel exists to carry secrets.
 */
export function parseStdinVariables(text: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Invalid --variables-stdin input: not valid JSON. ${STDIN_VARIABLES_FORMAT}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid --variables-stdin input. ${STDIN_VARIABLES_FORMAT}`);
  }

  const variables = Object.create(null) as Record<string, string>;
  for (const [key, value] of Object.entries(parsed)) {
    if (key.trim().length === 0 || typeof value !== 'string') {
      throw new Error(`Invalid --variables-stdin input. ${STDIN_VARIABLES_FORMAT}`);
    }
    variables[key] = value;
  }
  return variables;
}

/** Reads `--variables-stdin` input to the end of the stream. */
export async function readStdinVariables(
  stream: AsyncIterable<Buffer | string> & { isTTY?: boolean } = process.stdin,
): Promise<Record<string, string>> {
  if (stream.isTTY) {
    throw new Error(`--variables-stdin reads variables from piped input, but stdin is a terminal. ${STDIN_VARIABLES_FORMAT}`);
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk;
    size += buffer.length;
    if (size > MAX_STDIN_VARIABLES_BYTES) {
      throw new Error(`Invalid --variables-stdin input: larger than ${MAX_STDIN_VARIABLES_BYTES} bytes.`);
    }
    chunks.push(buffer);
  }

  return parseStdinVariables(Buffer.concat(chunks).toString('utf-8'));
}

/** Merges variables from stdin and `--variables`; an explicit `--variables` entry wins. */
function parseManualVariables(
  entries: string[] | undefined,
  stdinVariables?: Record<string, string>,
): Record<string, string> {
  const variables = Object.create(null) as Record<string, string>;
  for (const [key, value] of Object.entries(stdinVariables ?? {})) variables[key] = value;

  for (const entry of entries ?? []) {
    const separator = entry.indexOf('=');
    if (separator <= 0) {
      throw new Error(`Invalid --variables entry "${entry}". Expected key=value.`);
    }

    const key = entry.slice(0, separator).trim();
    if (key.length === 0) {
      throw new Error(`Invalid --variables entry "${entry}". Expected key=value.`);
    }

    variables[key] = entry.slice(separator + 1);
  }

  return variables;
}

async function withTlsVerificationSetting<T>(insecure: boolean | undefined, fn: () => Promise<T>): Promise<T> {
  if (!insecure) return fn();

  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  try {
    return await fn();
  } finally {
    if (previous === undefined) {
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    } else {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
    }
  }
}

export async function runSingleFile(
  file: string,
  opts: RunCommandOptions,
  callbacks?: {
    onSuiteStart?: (name: string, tags: string[]) => void;
    onTestResult?: (suite: string, result: import('./types.js').TestResult) => void;
  },
): Promise<RunResult | null> {
  return withTlsVerificationSetting(opts.insecure, async () => {
    const manualVariables = parseManualVariables(opts.variables, opts.stdinVariables);
    let tatFile: Awaited<ReturnType<typeof loadAndValidate>>['tatFile'];
    let env: Record<string, string>;

    try {
      const loaded = await loadAndValidate(file);
      tatFile = loaded.tatFile;
      const cwd = dirname(loaded.absPath);

      // 1. Resolve static env
      env = await resolveEnv(tatFile.env, loaded.absPath);

      // 2. Run setup command from JSON file
      if (tatFile.setup) {
        console.error(`Running setup: ${tatFile.setup}`);
        const setupEnv = await runSetup(tatFile.setup, cwd);
        env = { ...env, ...setupEnv };
      }

      // 3. Run --env-cmd flag
      if (opts.envCmd) {
        console.error(`Running env-cmd: ${opts.envCmd}`);
        const cmdEnv = await runSetup(opts.envCmd, cwd);
        env = { ...env, ...cmdEnv };
      }
    } catch (e) {
      throw new FileConfigError(e);
    }

    const mcp = isMcpTatFile(tatFile) ? tatFile.mcp : undefined;
    const tags = opts.tag ? opts.tag.split(',').map(t => t.trim()) : undefined;
    const suites = filterSuites(tatFile.suites as Suite<AnyTest>[], { tags, suiteName: opts.suite });

    // Return null if no suites match (caller decides if this is an error)
    if (suites.length === 0) return null;

    // 4. Warn about undefined variables
    const warnings = warnUndefinedVars(suites, { ...env, ...manualVariables }, mcp);
    for (const w of warnings) console.warn(w);

    // 5. Resolve effective global timeout
    const globalTimeout = opts.timeout ?? tatFile.timeout;

    // 6. An MCP test file runs its tests through one MCP session instead of HTTP requests.
    //    The MCP code (and the SDK behind it) is only loaded for such files.
    let executor: TestExecutor<AnyTest> | undefined;
    if (mcp) {
      const { createMcpExecutor } = await import('./mcp/testExecutor.js');
      executor = createMcpExecutor(mcp, { timeoutMs: globalTimeout }) as unknown as TestExecutor<AnyTest>;
    }

    try {
      return await run<AnyTest>(suites, env, {
        executor,
        tags,
        suiteName: opts.suite,
        testName: opts.test,
        variables: manualVariables,
        bail: opts.bail,
        timeout: globalTimeout,
        insecureTls: opts.insecure,
        onSuiteStart: callbacks?.onSuiteStart,
        onTestResult: callbacks?.onTestResult,
      });
    } catch (e) {
      if (e instanceof MissingVariablesError || e instanceof ConfigurationError) throw new FileConfigError(e);
      throw e;
    }
  });
}

async function runDirectory(dirPath: string, opts: RunCommandOptions): Promise<void> {
  const files = await discoverTestFiles(dirPath);

  if (files.length === 0) {
    console.error(`No .tat.json/.tat.yml/.tat.yaml files found in ${dirPath}`);
    process.exit(2);
    return;
  }

  const absDir = resolve(dirPath);
  const isLive = opts.output === 'console' && !opts.out;
  const fileResults: FileRunResult[] = [];
  const start = Date.now();
  let bailed = false;
  const fileErrors: FileRunError[] = [];

  for (const file of files) {
    if (bailed) break;

    const relFile = relative(absDir, file);

    if (isLive) {
      process.stdout.write(liveFileHeader(relFile));
    }

    try {
      const result = await runSingleFile(file, opts, {
        onSuiteStart: isLive
          ? (name, tags) => process.stdout.write(liveSuiteHeader(name, tags))
          : undefined,
        onTestResult: isLive
          ? (_suite, testResult) => process.stdout.write(liveTestResult(testResult))
          : undefined,
      });

      if (result === null) continue; // no matching suites, skip file

      fileResults.push({ file: relFile, result });

      if (opts.bail && result.failed > 0) {
        bailed = true;
      }
    } catch (e) {
      if (e instanceof NoTestsMatchedError) {
        continue; // no matching tests in this file, skip
      }
      if (!(e instanceof FileConfigError)) throw e; // unexpected: abort the run

      // Report the broken file and keep running the rest; the run exits 2 at the end.
      console.error(`${relFile}: ${e.message}`);
      fileErrors.push({ file: relFile, error: e.message });
      if (opts.bail) bailed = true;
    }
  }

  if (fileResults.length === 0 && fileErrors.length === 0) {
    console.error('No suites matched the given filters across all files.');
    process.exit(2);
    return;
  }

  const multiResult: MultiRunResult = {
    files: fileResults,
    total: fileResults.reduce((sum, f) => sum + f.result.total, 0),
    passed: fileResults.reduce((sum, f) => sum + f.result.passed, 0),
    failed: fileResults.reduce((sum, f) => sum + f.result.failed, 0),
    skipped: fileResults.reduce((sum, f) => sum + f.result.skipped, 0),
    durationMs: Date.now() - start,
    ...(fileErrors.length > 0 ? { errors: fileErrors } : {}),
  };

  if (isLive) {
    process.stdout.write(multiLiveSummary(multiResult) + '\n');
  } else {
    const output = multiReport(multiResult, opts.output as OutputFormat);
    if (opts.out) {
      await writeFile(opts.out, output, 'utf-8');
      if (opts.output === 'console') {
        process.stdout.write(output + '\n');
      } else {
        console.log(`Output written to ${opts.out}`);
      }
    } else {
      process.stdout.write(output + '\n');
    }
  }

  if (fileErrors.length > 0) {
    console.error(`${fileErrors.length} file${fileErrors.length !== 1 ? 's' : ''} could not be run.`);
    process.exit(2);
    return;
  }

  process.exit(multiResult.failed > 0 ? 1 : 0);
}

export async function runCommand(file: string, options: RunCommandOptions): Promise<void> {
  try {
    // Stdin is read once, before anything else, so the values never appear in process arguments.
    const opts: RunCommandOptions = options.variablesStdin && options.stdinVariables === undefined
      ? { ...options, stdinVariables: await readStdinVariables() }
      : options;
    validateRunOptions(opts);

    // Directory mode
    if (await isDirectory(file)) {
      await runDirectory(file, opts);
      return;
    }

    // Single-file mode (existing behavior)
    const isLive = opts.output === 'console' && !opts.out;

    const result = await runSingleFile(file, opts, {
      onSuiteStart: isLive
        ? (name, tags) => process.stdout.write(liveSuiteHeader(name, tags))
        : undefined,
      onTestResult: isLive
        ? (_suite, testResult) => process.stdout.write(liveTestResult(testResult))
        : undefined,
    });

    if (result === null) {
      console.error('No suites matched the given filters.');
      process.exit(2);
      return;
    }

    if (isLive) {
      process.stdout.write(liveSummary(result) + '\n');
    } else {
      const output = report(result, opts.output as OutputFormat);
      if (opts.out) {
        await writeFile(opts.out, output, 'utf-8');
        if (opts.output === 'console') {
          process.stdout.write(output + '\n');
        } else {
          console.log(`Output written to ${opts.out}`);
        }
      } else {
        process.stdout.write(output + '\n');
      }
    }

    process.exit(result.failed > 0 ? 1 : 0);
    return;
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
    return;
  }
}

export async function validateCommand(file: string): Promise<void> {
  try {
    // Directory mode
    if (await isDirectory(file)) {
      await validateDirectory(file);
      return;
    }

    // Single-file mode (existing behavior)
    const { tatFile, absPath } = await loadAndValidate(file);
    const env = await resolveEnv(tatFile.env, absPath);
    const warnings = warnUndefinedVars(tatFile.suites as Suite<AnyTest>[], env, isMcpTatFile(tatFile) ? tatFile.mcp : undefined);

    if (warnings.length > 0) {
      console.log(`${file}: valid (${warnings.length} warning${warnings.length !== 1 ? 's' : ''})`);
      for (const w of warnings) console.warn(w);
    } else {
      console.log(`${file}: valid`);
    }

    process.exit(0);
    return;
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
    return;
  }
}

async function validateDirectory(dirPath: string): Promise<void> {
  const files = await discoverTestFiles(dirPath);

  if (files.length === 0) {
    console.error(`No .tat.json/.tat.yml/.tat.yaml files found in ${dirPath}`);
    process.exit(2);
    return;
  }

  const absDir = resolve(dirPath);
  let hasError = false;

  for (const file of files) {
    const relFile = relative(absDir, file);
    try {
      const { tatFile, absPath } = await loadAndValidate(file);
      const env = await resolveEnv(tatFile.env, absPath);
      const warnings = warnUndefinedVars(tatFile.suites as Suite<AnyTest>[], env, isMcpTatFile(tatFile) ? tatFile.mcp : undefined);

      if (warnings.length > 0) {
        console.log(`${relFile}: valid (${warnings.length} warning${warnings.length !== 1 ? 's' : ''})`);
        for (const w of warnings) console.warn(w);
      } else {
        console.log(`${relFile}: valid`);
      }
    } catch (e) {
      console.error(`${relFile}: ${(e as Error).message}`);
      hasError = true;
    }
  }

  process.exit(hasError ? 2 : 0);
}

program
  .command('run <file>')
  .description('Run API or MCP tests from a JSON/YAML test file or directory')
  .option('--tag <tags>', 'filter suites by tag, comma-separated (OR logic)')
  .option('--suite <name>', 'run a single suite by name')
  .option('--test <name>', 'run a single test by name (requires --suite)')
  .option('--output <format>', 'output format: console | json | junit', 'console')
  .option('--out <file>', 'write output to a file (useful for json/junit)')
  .option('--bail', 'stop on first test failure')
  .option('--env-cmd <command>', 'run a command before tests; its JSON stdout is merged into env')
  .option('--timeout <ms>', 'request timeout in milliseconds (overrides file-level timeout); MCP files default to 30000', (v) => Number(v))
  .option('--insecure', 'disable TLS certificate verification for HTTPS requests')
  .option('--variables <key=value>', 'supply a manual variable value for the run; repeatable', (value, acc: string[] = []) => [...acc, value], [])
  .option('--variables-stdin', 'read manual variables as one JSON object from stdin; keeps secrets out of process arguments')
  .action(runCommand);

program
  .command('validate <file>')
  .description('Validate a test file or directory without running tests')
  .action(validateCommand);

// Only parse when executed directly as a CLI entry point (not imported in tests).
// Resolve symlinks on both sides so `npm link` works correctly on Windows.
function isCLIEntry(): boolean {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return process.argv[1] === fileURLToPath(import.meta.url);
  }
}
if (isCLIEntry()) {
  program.parse();
}
