import { parse as parseYaml } from 'yaml';
import { describeJsonError, describeYamlError } from './parseDiagnostics.js';

export const TAT_EXTENSIONS = ['.tat.json', '.tat.yml', '.tat.yaml'] as const;

export function isTatFile(filePath: string): boolean {
  return TAT_EXTENSIONS.some((ext) => filePath.endsWith(ext));
}

export function isYamlTatFile(filePath: string): boolean {
  return filePath.endsWith('.tat.yml') || filePath.endsWith('.tat.yaml');
}

/**
 * Parse test file content. Parse errors name the file and the line/column but never quote the
 * file's contents, which may hold secrets (see parseDiagnostics.ts).
 */
export function parseTatFileContent(filePath: string, raw: string): unknown {
  if (filePath.endsWith('.tat.json')) {
    try {
      return JSON.parse(raw);
    } catch (error) {
      throw new Error(`Invalid JSON in ${filePath}: ${describeJsonError(error, raw)}`);
    }
  }

  if (isYamlTatFile(filePath)) {
    try {
      return parseYaml(raw);
    } catch (error) {
      throw new Error(`Invalid YAML in ${filePath}: ${describeYamlError(error)}`);
    }
  }

  throw new Error(`Unsupported file format: ${filePath}`);
}

/** Parse an external env file (JSON), with the same secret-safe error description. */
export function parseEnvFileContent(envPath: string, raw: string): Record<string, string> {
  try {
    return JSON.parse(raw) as Record<string, string>;
  } catch (error) {
    throw new Error(`Invalid JSON in env file ${envPath}: ${describeJsonError(error, raw)}`);
  }
}
