import * as vscode from 'vscode';
import { isTatFile, isYamlTatFile, parseTatFileContent, validateTatFile } from '@tat/shared';

/** Check whether a file path ends with a recognised TAT extension. */
export { isTatFile };

export interface ParsedTest {
  name: string;
  range: vscode.Range;
}

export interface ParsedSuite {
  name: string;
  range: vscode.Range;
  tests: ParsedTest[];
}

export interface ParsedFile {
  suites: ParsedSuite[];
  fileRange: vscode.Range;
  /**
   * Set when the file parses but fails the same schema validation the CLI applies
   * (e.g. a misspelled `asserts` key). Suites are still returned for navigation.
   */
  schemaError?: string;
}

/** An entry is only navigable when it is an object with a string `name`; anything else is left to the schema error. */
function namedEntry(value: unknown): (Record<string, unknown> & { name: string }) | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entry = value as Record<string, unknown>;
  return typeof entry.name === 'string' ? (entry as Record<string, unknown> & { name: string }) : undefined;
}

/**
 * Parse a .tat.json / .tat.yml / .tat.yaml file and return suite/test names
 * with their line positions. Shared helpers from `@tat/shared` handle the
 * JSON/YAML structure parsing while this module adds VS Code-specific range
 * mapping for suites and tests.
 */
export function parseTestFile(text: string, fileName = '.tat.json'): ParsedFile {
  const data = parseTatFileContent(fileName, text);

  const lines = text.split('\n');

  const validation = validateTatFile(data);
  const schemaError = validation.success ? undefined : validation.error;

  // The raw structure is not validated yet (schemaError may be set), so navigation below only
  // follows well-shaped entries; malformed ones are skipped instead of throwing and hiding schemaError.
  const rawSuites = data !== null && typeof data === 'object' ? (data as { suites?: unknown }).suites : undefined;
  if (!Array.isArray(rawSuites)) return { suites: [], fileRange: lineRange(lines, 0), schemaError };

  // Find the line that contains the "suites" key for the file-level CodeLens anchor
  const suitesKeyLine = lines.findIndex(l => /"suites"\s*:/.test(l) || /^\s*suites\s*:/.test(l));
  const fileRange = lineRange(lines, suitesKeyLine >= 0 ? suitesKeyLine : 0);

  const yaml = isYamlTatFile(fileName);
  const suites: ParsedSuite[] = [];
  let cursor = 0;

  for (const rawSuite of rawSuites) {
    const suite = namedEntry(rawSuite);
    if (!suite) continue;

    const suiteLine = findNameLine(lines, suite.name, cursor, yaml);
    const suiteRange = lineRange(lines, suiteLine);
    const tests: ParsedTest[] = [];
    let testCursor = suiteLine + 1;

    const rawTests = Array.isArray(suite.tests) ? suite.tests : [];
    for (const rawTest of rawTests) {
      const test = namedEntry(rawTest);
      if (!test) continue;

      const testLine = findNameLine(lines, test.name, testCursor, yaml);
      tests.push({ name: test.name, range: lineRange(lines, testLine) });
      testCursor = testLine + 1;
    }

    suites.push({ name: suite.name, range: suiteRange, tests });
    cursor = testCursor;
  }

  return { suites, fileRange, schemaError };
}

/**
 * Find the line index (0-based) of the first `name: "value"` match at or after startLine.
 * Handles both JSON (`"name": "value"`) and YAML (`name: value`, `name: "value"`, `name: 'value'`).
 */
function findNameLine(lines: string[], name: string, startLine: number, yaml: boolean): number {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = yaml
    ? new RegExp(`^\\s*(?:-\\s*)?name\\b\\s*:\\s*(?:"${escaped}"|'${escaped}'|${escaped})\\s*$`)
    : new RegExp(`"name"\\s*:\\s*"${escaped}"`);
  for (let i = startLine; i < lines.length; i++) {
    if (pattern.test(lines[i])) return i;
  }
  return startLine;
}

function lineRange(lines: string[], lineIndex: number): vscode.Range {
  const len = lines[lineIndex]?.length ?? 0;
  return new vscode.Range(lineIndex, 0, lineIndex, len);
}
