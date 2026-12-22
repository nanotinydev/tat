import type { RunResult } from '@tat/shared';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export type {
  AssertionResult,
  TestResult,
  SuiteResult,
  RunResult,
} from '@tat/shared';

export interface Suite {
  name: string;
  tags?: string[];
  tests: Test[];
  skip?: boolean;
}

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
