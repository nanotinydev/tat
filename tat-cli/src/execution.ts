import type { AnyTest, TestResult } from './types.js';

export interface ExecutedTest {
  result: TestResult;
  /** Values captured from the result, merged into the variables of later tests. */
  captures: Record<string, string>;
}

/**
 * Performs the operation one kind of test file describes. The runner owns everything the two
 * kinds share (filtering, skip, bail, capture flow, totals); an executor only knows how to
 * perform a single test and what it must set up or release around a file run.
 */
export interface TestExecutor<T extends AnyTest> {
  /**
   * Called once, before the first test, only when at least one test will actually run.
   * `fileVars` are the file-level variables (env, setup and manual variables, no captures).
   * Throws {@link ConfigurationError} when the file's configuration cannot be used.
   */
  prepare(fileVars: Record<string, string>): void | Promise<void>;
  /** Runs one test that is not skipped. Test failures are returned, not thrown. */
  execute(test: T, vars: Record<string, string>): Promise<ExecutedTest>;
  /** Releases whatever the run opened. Called once, whether the run finished, bailed or threw. */
  close(): Promise<void>;
}

/**
 * A problem with a test file's configuration that is only found once variables are resolved.
 * The CLI reports it like any other unusable file: exit code 2.
 */
export class ConfigurationError extends Error {
  readonly code = 'CONFIGURATION_ERROR';

  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationError';
  }
}
