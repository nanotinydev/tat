import { readFile } from 'fs/promises';
import * as path from 'path';
import { parseEnvFileContent, parseTatFileContent } from '@tat/shared';

/** A test from either kind of file: HTTP tests send url/headers/body, MCP tests send params. */
interface PromptTest {
  name: string;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
  params?: unknown;
  capture?: Record<string, string>;
  skip?: boolean;
}

interface PromptSuite {
  name: string;
  skip?: boolean;
  tests: PromptTest[];
}

interface PromptTatFile {
  env?: string | Record<string, string>;
  setup?: string;
  /** Present only in an MCP test file. */
  mcp?: { url?: unknown; headers?: unknown };
  suites: PromptSuite[];
}

/**
 * A variable the run needs a value for. Exactly one of the two origins is set:
 * `sourceTestName` when an earlier test would normally capture it, or `mcpField` when the
 * file's MCP connection uses it and env does not define it (captures can never supply those).
 */
export interface PromptVariable {
  variable: string;
  sourceTestName?: string;
  /** `headers` values are usually credentials, so the prompt masks what is typed. */
  mcpField?: 'url' | 'headers';
  /**
   * Set for every variable of an MCP test file. Such values must reach the CLI through stdin,
   * not process arguments: connection values and captured values are often credentials.
   */
  sensitive?: true;
}

/** True when the selection contains at least one test that would actually run. */
function hasExecutableTest(tatFile: PromptTatFile, suiteName: string | undefined, testName: string | undefined): boolean {
  return tatFile.suites.some((suite) => {
    if (suiteName !== undefined && suite.name !== suiteName) return false;
    if (suite.skip === true || !Array.isArray(suite.tests)) return false;
    return suite.tests.some((test) => test.skip !== true && (testName === undefined || test.name === testName));
  });
}

function findMcpConfigVariables(tatFile: PromptTatFile, known: Set<string>): PromptVariable[] {
  const mcp = tatFile.mcp;
  if (mcp === null || typeof mcp !== 'object') return [];

  const headerRefs = new Set(extractVarRefs(mcp.headers));
  const refs = new Set([...extractVarRefs(mcp.url), ...headerRefs]);

  return [...refs]
    .filter((ref) => !known.has(ref))
    .map((ref) => ({
      variable: ref,
      mcpField: headerRefs.has(ref) ? 'headers' as const : 'url' as const,
      sensitive: true as const,
    }));
}

function parseTatFile(text: string, filePath: string): PromptTatFile {
  const parsed = parseTatFileContent(filePath, text);

  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !('suites' in parsed) ||
    !Array.isArray((parsed as { suites?: unknown }).suites)
  ) {
    throw new Error(`Invalid test file ${filePath}: expected an object with a suites array.`);
  }

  return parsed as PromptTatFile;
}

async function resolveEnv(
  env: string | Record<string, string> | undefined,
  filePath: string,
): Promise<Record<string, string>> {
  if (!env) return {};
  if (typeof env === 'object') return env;

  const envPath = path.resolve(path.dirname(filePath), env);
  let raw: string;
  try {
    raw = await readFile(envPath, 'utf-8');
  } catch {
    throw new Error(`Cannot read env file: ${envPath}`);
  }

  return parseEnvFileContent(envPath, raw);
}

function extractVarRefs(value: unknown): string[] {
  const refs: string[] = [];

  function scan(v: unknown): void {
    if (typeof v === 'string') {
      const pattern = /\{\{(\w+)\}\}/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(v)) !== null) refs.push(match[1]);
      return;
    }

    if (Array.isArray(v)) {
      v.forEach(scan);
      return;
    }

    if (v !== null && typeof v === 'object') {
      Object.values(v as Record<string, unknown>).forEach(scan);
    }
  }

  scan(value);
  return refs;
}

export async function findPromptVariables(
  filePath: string,
  suiteName: string | undefined,
  testName: string | undefined,
): Promise<PromptVariable[] | null> {
  const selectsOneTest = Boolean(suiteName && testName);

  let tatFile: PromptTatFile;
  let env: Record<string, string>;
  try {
    const raw = await readFile(filePath, 'utf-8');
    tatFile = parseTatFile(raw, filePath);

    if (tatFile.setup) {
      return null;
    }

    env = await resolveEnv(tatFile.env, filePath);
  } catch (error) {
    // A file or suite run needs nothing from here that the CLI will not report better itself.
    if (!selectsOneTest) return [];
    throw error;
  }

  const known = new Set(Object.keys(env));
  const isMcpFile = tatFile.mcp !== null && typeof tatFile.mcp === 'object';
  // Like the CLI, the MCP connection is only needed when a selected test will actually run.
  // If everything selected is skipped, ask for nothing so the skipped result is still reported.
  const missing: PromptVariable[] = hasExecutableTest(tatFile, suiteName, testName)
    ? findMcpConfigVariables(tatFile, known)
    : [];

  if (!selectsOneTest) {
    return missing;
  }

  const suites = tatFile.suites.filter((suite) => suite.name === suiteName);
  const captureOrigins = new Map<string, string>();

  for (const suite of suites) {
    const suiteSkipped = suite.skip === true;

    for (const test of suite.tests) {
      const testSkipped = suiteSkipped || test.skip === true;
      const isSelectedTest = test.name === testName;

      if (isSelectedTest && !testSkipped) {
        const refs = new Set([
          ...extractVarRefs(test.url),
          ...extractVarRefs(test.headers),
          ...extractVarRefs(test.body),
          ...extractVarRefs(test.params),
        ]);

        for (const ref of refs) {
          const sourceTestName = captureOrigins.get(ref);
          const alreadyAsked = missing.some((entry) => entry.variable === ref);
          if (!known.has(ref) && sourceTestName && !alreadyAsked) {
            missing.push(isMcpFile ? { variable: ref, sourceTestName, sensitive: true } : { variable: ref, sourceTestName });
          }
        }
      }

      if (!testSkipped && test.capture) {
        for (const key of Object.keys(test.capture)) {
          captureOrigins.set(key, test.name);
        }
      }
    }
  }

  return missing;
}

/** The question shown when asking for a variable's value. Never includes any stored value. */
export function formatVariablePrompt(entry: PromptVariable): string {
  const variableRef = `{{${entry.variable}}}`;
  if (entry.mcpField) {
    return `Enter a value for ${variableRef}. The MCP ${entry.mcpField === 'headers' ? 'headers use' : 'url uses'} it and env does not define it.`;
  }
  return `Enter a value for ${variableRef}. It is normally captured by earlier test "${entry.sourceTestName}".`;
}

export interface PromptValues {
  /** Passed to the CLI as `--variables key=value` (works with every CLI version). */
  variables: Record<string, string>;
  /** Passed to the CLI through stdin so they never appear in process arguments. */
  secretVariables: Record<string, string>;
}

/** Sorts the entered values by the channel each one must travel through. */
export function splitPromptValues(entries: readonly PromptVariable[], values: Readonly<Record<string, string>>): PromptValues {
  const result: PromptValues = { variables: {}, secretVariables: {} };
  for (const entry of entries) {
    if (!Object.hasOwn(values, entry.variable)) continue;
    const target = entry.sensitive ? result.secretVariables : result.variables;
    target[entry.variable] = values[entry.variable];
  }
  return result;
}
