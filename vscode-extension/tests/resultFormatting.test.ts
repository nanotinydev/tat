import { describe, expect, it } from 'vitest';

import {
  formatFailedAssertion,
  formatFailureMessages,
  formatTestResultResponseLines,
} from '../src/resultFormatting';

describe('resultFormatting', () => {
  it('formats failed assertions with inline actual values', () => {
    expect(formatFailedAssertion({
      expr: '$status == 200',
      passed: false,
      actual: [{ operand: '$status', value: 500 }],
    })).toBe('$status == 200 (actual: $status=500)');

    expect(formatFailedAssertion({
      expr: 'name == "Alice"',
      passed: false,
      error: 'query failed',
      actual: [{ operand: 'name', value: 'Bob' }],
    })).toBe('name == "Alice" (actual: name="Bob"): query failed');
  });

  it('formats response status before headers and body', () => {
    expect(formatTestResultResponseLines({
      name: 'Create user',
      passed: true,
      durationMs: 10,
      assertions: [],
      responseStatus: 201,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: { id: 123 },
    })).toEqual([
      '        Response Status: 201',
      '        Response Headers:',
      '          content-type: application/json',
      '        Response Body:',
      '          {',
      '            "id": 123',
      '          }',
    ]);
  });

  it('lists the error first and then every failed assertion', () => {
    expect(formatFailureMessages({
      name: 'Tool error',
      passed: false,
      durationMs: 5,
      error: 'Tool returned an error result (isError: true).',
      assertions: [
        { expr: 'isError == true', passed: true },
        { expr: "content.text == 'x'", passed: false, actual: [{ operand: 'content.text', value: 'y' }] },
      ],
    })).toEqual([
      'Tool returned an error result (isError: true).',
      "Assertion failed: content.text == 'x' (actual: content.text=\"y\")",
    ]);

    expect(formatFailureMessages({ name: 'ok', passed: false, durationMs: 1, assertions: [] })).toEqual([]);
  });

  it('prints an MCP result body without inventing an HTTP status or headers', () => {
    const lines = formatTestResultResponseLines({
      name: 'Echo',
      passed: true,
      durationMs: 5,
      assertions: [],
      responseBody: { content: [{ type: 'text', text: 'hi' }], structuredContent: { message: 'hi' } },
    });

    expect(lines[0]).toBe('        Response Body:');
    expect(lines.join('\n')).toContain('"message": "hi"');
    expect(lines.join('\n')).not.toMatch(/Response Status|Response Headers/);
  });
});
