import type { AnyTest, McpConfig, Suite } from './types.js';

export interface MissingVariable {
  suiteName: string;
  testName: string;
  variable: string;
  sourceTestName?: string;
}

export function extractVarRefs(value: unknown): string[] {
  const refs: string[] = [];

  function scan(v: unknown): void {
    if (typeof v === 'string') {
      const pattern = /\{\{(\w+)\}\}/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(v)) !== null) {
        refs.push(match[1]);
      }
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

/**
 * Variable references in the parts of a test that are sent to the server: `url`, `headers` and
 * `body` for an HTTP test, `params` for an MCP test.
 */
export function requestVarRefs(test: AnyTest): string[] {
  const fields = test as { url?: unknown; headers?: unknown; body?: unknown; params?: unknown };
  return [
    ...extractVarRefs(fields.url),
    ...extractVarRefs(fields.headers),
    ...extractVarRefs(fields.body),
    ...extractVarRefs(fields.params),
  ];
}

/** Variable references in an MCP test file's root `mcp` object (endpoint URL and headers). */
export function mcpConfigVarRefs(mcp: McpConfig | undefined): string[] {
  if (!mcp) return [];
  return [...extractVarRefs(mcp.url), ...extractVarRefs(mcp.headers)];
}

export function findMissingVariablesForSelectedTests(
  suites: Suite<AnyTest>[],
  env: Record<string, string>,
  testName: string,
  manualVariables: Record<string, string> = {},
): MissingVariable[] {
  const selectedKnown = new Set([
    ...Object.keys(env),
    ...Object.keys(manualVariables),
  ]);
  const precedingCaptureOrigins = new Map<string, string>();
  const missing: MissingVariable[] = [];

  for (const suite of suites) {
    const suiteSkipped = suite.skip === true;

    for (const test of suite.tests) {
      const isSelectedTest = test.name === testName;
      const testSkipped = suiteSkipped || test.skip === true;

      if (isSelectedTest && !testSkipped) {
        const refs = new Set(requestVarRefs(test));

        for (const ref of refs) {
          if (selectedKnown.has(ref)) continue;
          missing.push({
            suiteName: suite.name,
            testName: test.name,
            variable: ref,
            sourceTestName: precedingCaptureOrigins.get(ref),
          });
        }

        if (test.capture) {
          for (const key of Object.keys(test.capture)) {
            selectedKnown.add(key);
          }
        }
      }

      if (!testSkipped && test.capture) {
        for (const key of Object.keys(test.capture)) {
          precedingCaptureOrigins.set(key, test.name);
        }
      }
    }
  }

  return missing;
}

export function formatMissingVariablesError(missing: MissingVariable[]): string {
  const lines = missing.map((entry) => {
    const variableRef = `{{${entry.variable}}}`;
    if (entry.sourceTestName) {
      return `Selected test "${entry.testName}" in suite "${entry.suiteName}" requires "${variableRef}", which is normally captured by earlier test "${entry.sourceTestName}".`;
    }

    return `Selected test "${entry.testName}" in suite "${entry.suiteName}" requires "${variableRef}", but it is not defined in env or supplied via --variables.`;
  });

  const suggestions = missing.map((entry) => `--variables ${entry.variable}=<value>`).join(' ');
  lines.push(`Run the suite instead, or pass ${suggestions}.`);
  return lines.join('\n');
}
