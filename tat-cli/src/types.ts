import type { McpConfig, McpTatTest, RunResult } from '@tat/shared';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export type {
  AssertionResult,
  TestResult,
  SuiteResult,
  RunResult,
} from '@tat/shared';

export type { McpConfig };

/** A test in an MCP test file: one `tools/list` or `tools/call` operation. */
export type McpTest = McpTatTest;

/** A test from either kind of file. A file never mixes the two. */
export type AnyTest = Test | McpTest;

export interface Suite<T extends AnyTest = Test> {
  name: string;
  tags?: string[];
  tests: T[];
  skip?: boolean;
}

/** A test in an HTTP test file. */
export interface Test {
  name: string;
  method: HttpMethod;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  assert: string[];
  capture?: Record<string, string>;
  response?: true | {
    status?: true;
    body?: true;
    headers?: true;
    header?: true;
  };
  skip?: boolean;
  timeout?: number;
}
export interface FileRunResult {
  file: string;
  result: RunResult;
}

/** A file in a directory run that could not be run (invalid file, env, setup, or missing variables). */
export interface FileRunError {
  file: string;
  error: string;
}

export interface MultiRunResult {
  files: FileRunResult[];
  /** Present only when at least one file could not be run. */
  errors?: FileRunError[];
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
}
