import type { AssertionResult, TestResult } from './types';

function formatActualValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  const json = JSON.stringify(value);
  return json === undefined ? String(value) : json;
}

function formatActuals(assertion: AssertionResult): string {
  if (!assertion.actual || assertion.actual.length === 0) return '';
  const details = assertion.actual
    .map(({ operand, value }) => `${operand}=${formatActualValue(value)}`)
    .join(', ');
  return ` (actual: ${details})`;
}

export function formatFailedAssertion(assertion: AssertionResult): string {
  const errDetail = assertion.error ? `: ${assertion.error}` : '';
  return `${assertion.expr}${formatActuals(assertion)}${errDetail}`;
}

/**
 * Messages explaining why a test failed: the request or MCP error first, then every failed
 * assertion. An MCP test can have both (a tool error whose assertions also failed).
 */
export function formatFailureMessages(testResult: TestResult): string[] {
  return [
    ...(testResult.error ? [testResult.error] : []),
    ...testResult.assertions
      .filter((assertion) => !assertion.passed)
      .map((assertion) => `Assertion failed: ${formatFailedAssertion(assertion)}`),
  ];
}

export function formatTestResultResponseLines(testResult: TestResult): string[] {
  const lines: string[] = [];

  if (testResult.responseStatus !== undefined) {
    lines.push(`        Response Status: ${testResult.responseStatus}`);
  }

  if (testResult.responseHeaders) {
    lines.push('        Response Headers:');
    for (const [header, value] of Object.entries(testResult.responseHeaders)) {
      lines.push(`          ${header}: ${value}`);
    }
  }

  if (testResult.responseBody !== undefined) {
    const bodyText = typeof testResult.responseBody === 'string'
      ? testResult.responseBody
      : JSON.stringify(testResult.responseBody, null, 2);
    lines.push('        Response Body:');
    for (const line of bodyText.split('\n')) {
      lines.push(`          ${line}`);
    }
  }

  return lines;
}
