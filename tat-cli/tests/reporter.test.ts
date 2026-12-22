import { describe, it, expect } from 'vitest';
import { report, multiReport, liveFileHeader, liveTestResult } from '../src/reporter.js';
import type { RunResult, MultiRunResult } from '../src/types.js';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const passResult: RunResult = {
  suites: [
    {
      name: 'User API',
      tags: ['smoke'],
      tests: [
        {
          name: 'Get user',
          passed: true,
          assertions: [{ expr: '$status == 200', passed: true }],
          durationMs: 50,
        },
      ],
    },
  ],
  total: 1,
  passed: 1,
  failed: 0,
  skipped: 0,
  durationMs: 55,
};

const failResult: RunResult = {
  suites: [
    {
      name: 'User API',
      tags: [],
      tests: [
        {
          name: 'Get user',
          passed: false,
          assertions: [
            { expr: '$status == 200', passed: true },
            { expr: 'name == "Bob"', passed: false, actual: [{ operand: 'name', value: 'Alice' }] },
          ],
          durationMs: 30,
        },
      ],
    },
  ],
  total: 1,
  passed: 0,
  failed: 1,
  skipped: 0,
  durationMs: 35,
};

describe('report - console', () => {
  it('includes suite name', () => {
    const output = report(passResult, 'console');
    expect(output).toContain('User API');
  });

  it('includes test name', () => {
    const output = report(passResult, 'console');
    expect(output).toContain('Get user');
  });

  it('shows passed summary', () => {
    const output = report(passResult, 'console');
    expect(output).toContain('1 passed');
  });

  it('shows failed assertion expression', () => {
    const output = report(failResult, 'console');
    expect(output).toContain('name == "Bob"');
  });

  it('shows actual values on failed assertion lines', () => {
    const output = report(failResult, 'console');
    expect(output).toContain('actual: name="Alice"');
  });

  it('shows response status when present', () => {
    const result: RunResult = {
      suites: [
        {
          name: 'User API',
          tags: [],
          tests: [
            {
              name: 'Create user',
              passed: true,
              assertions: [],
              durationMs: 12,
              responseStatus: 201,
            },
          ],
        },
      ],
      total: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      durationMs: 12,
    };

    const output = report(result, 'console');
    expect(output).toContain('Response status:');
    expect(output).toContain('201');
  });
});

describe('report - json', () => {
  it('returns valid JSON', () => {
    const output = report(passResult, 'json');
    expect(() => JSON.parse(output)).not.toThrow();
  });

  it('contains total and passed counts', () => {
    const parsed = JSON.parse(report(passResult, 'json'));
    expect(parsed.total).toBe(1);
    expect(parsed.passed).toBe(1);
    expect(parsed.failed).toBe(0);
  });
});

describe('report - junit', () => {
  it('returns valid XML header', () => {
    const output = report(passResult, 'junit');
    expect(output).toContain('<?xml version="1.0"');
    expect(output).toContain('<testsuites');
  });

  it('includes testcase element', () => {
    const output = report(passResult, 'junit');
    expect(output).toContain('<testcase name="Get user"');
  });

  it('includes failure element for failed test', () => {
    const output = report(failResult, 'junit');
    expect(output).toContain('<failure');
    expect(output).toContain('name == &quot;Bob&quot;');
    expect(output).toContain('actual: name=&quot;Alice&quot;');
  });

  it('escapes XML special characters', () => {
    const result: RunResult = {
      suites: [
        {
          name: 'Suite <&>',
          tags: [],
          tests: [{ name: 'test', passed: true, assertions: [], durationMs: 1 }],
        },
      ],
      total: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      durationMs: 1,
    };
    const output = report(result, 'junit');
    expect(output).toContain('Suite &lt;&amp;&gt;');
  });

  it('strips ANSI colour codes and XML-invalid characters so the report stays parseable', () => {
    const dirty = '\u001B[31mred\u001B[0m bell\u0007 nul\u0000 lone\uD800 nonchar\uFFFF';
    const result: RunResult = {
      suites: [{
        name: `Suite ${dirty}`,
        tags: [],
        tests: [
          { name: `Test ${dirty}`, passed: false, assertions: [], durationMs: 1, error: `Error ${dirty}` },
          {
            name: 'Assertion',
            passed: false,
            durationMs: 1,
            assertions: [{ expr: `x == "${dirty}"`, passed: false, actual: [{ operand: 'x', value: dirty }] }],
          },
        ],
      }],
      total: 2,
      passed: 0,
      failed: 2,
      skipped: 0,
      durationMs: 2,
    };

    const output = report(result, 'junit');

    expectOnlyXml10Chars(output);
    expect(output).toContain('Test red bell nul lone nonchar');
    expect(output).toContain('Error red bell nul lone nonchar');
  });
});

/**
 * Asserts every character is allowed by the XML 1.0 `Char` production — the rule XML parsers
 * enforce when they reject a JUnit file containing control characters or lone surrogates.
 */
function expectOnlyXml10Chars(xml: string): void {
  const invalid = [...xml].filter((ch) => {
    const cp = ch.codePointAt(0)!;
    return !(
      cp === 0x9 || cp === 0xA || cp === 0xD
      || (cp >= 0x20 && cp <= 0xD7FF)
      || (cp >= 0xE000 && cp <= 0xFFFD)
      || (cp >= 0x10000 && cp <= 0x10FFFF)
    );
  });
  expect(invalid.map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)).toEqual([]);
}

describe('report — skipped tests', () => {
  const skippedResult: RunResult = {
    suites: [
      {
        name: 'Suite',
        tags: [],
        tests: [
          { name: 'Active test', passed: true, assertions: [], durationMs: 10 },
          { name: 'Skipped test', passed: false, skipped: true, assertions: [], durationMs: 0 },
        ],
      },
    ],
    total: 2,
    passed: 1,
    failed: 0,
    skipped: 1,
    durationMs: 15,
  };

  it('console: shows ⊘ and (skipped) label for skipped tests', () => {
    const output = report(skippedResult, 'console');
    expect(output).toContain('Skipped test');
    expect(output).toContain('(skipped)');
  });

  it('console: summary includes skipped count', () => {
    const output = report(skippedResult, 'console');
    expect(output).toContain('1 skipped');
  });

  it('junit: skipped test uses <skipped/> element', () => {
    const output = report(skippedResult, 'junit');
    expect(output).toContain('<skipped/>');
  });

  it('junit: skipped attribute on testsuites element', () => {
    const output = report(skippedResult, 'junit');
    expect(output).toContain('skipped="1"');
  });
});

// --- Multi-file reporter tests ---

const multiResult: MultiRunResult = {
  files: [
    {
      file: 'auth.tat.json',
      result: {
        suites: [
          {
            name: 'Auth Suite',
            tags: ['smoke'],
            tests: [
              { name: 'Login', passed: true, assertions: [{ expr: '$status == 200', passed: true }], durationMs: 120 },
            ],
          },
        ],
        total: 1, passed: 1, failed: 0, skipped: 0, durationMs: 120,
      },
    },
    {
      file: 'users.tat.json',
      result: {
        suites: [
          {
            name: 'User CRUD',
            tags: ['users'],
            tests: [
              { name: 'Create user', passed: true, assertions: [], durationMs: 200 },
              { name: 'Delete user', passed: false, assertions: [{ expr: '$status == 204', passed: false, actual: [{ operand: '$status', value: 500 }] }], durationMs: 150 },
            ],
          },
        ],
        total: 2, passed: 1, failed: 1, skipped: 0, durationMs: 350,
      },
    },
  ],
  total: 3, passed: 2, failed: 1, skipped: 0, durationMs: 470,
};

describe('multiReport — console', () => {
  it('includes file names', () => {
    const output = multiReport(multiResult, 'console');
    expect(output).toContain('auth.tat.json');
    expect(output).toContain('users.tat.json');
  });

  it('includes suite and test names', () => {
    const output = multiReport(multiResult, 'console');
    expect(output).toContain('Auth Suite');
    expect(output).toContain('Login');
    expect(output).toContain('User CRUD');
    expect(output).toContain('Delete user');
  });

  it('shows file count in summary', () => {
    const output = multiReport(multiResult, 'console');
    expect(output).toContain('2 files');
  });

  it('shows failed assertion expression', () => {
    const output = multiReport(multiResult, 'console');
    expect(output).toContain('$status == 204');
  });

  it('shows actual values on failed assertion lines', () => {
    const output = multiReport(multiResult, 'console');
    expect(output).toContain('actual: $status=500');
  });
});

describe('multiReport — json', () => {
  it('returns valid JSON', () => {
    const output = multiReport(multiResult, 'json');
    expect(() => JSON.parse(output)).not.toThrow();
  });

  it('contains files array with correct structure', () => {
    const parsed = JSON.parse(multiReport(multiResult, 'json'));
    expect(parsed.files).toHaveLength(2);
    expect(parsed.files[0].file).toBe('auth.tat.json');
    expect(parsed.total).toBe(3);
    expect(parsed.failed).toBe(1);
  });
});

describe('multiReport — junit', () => {
  it('returns valid XML header', () => {
    const output = multiReport(multiResult, 'junit');
    expect(output).toContain('<?xml version="1.0"');
    expect(output).toContain('<testsuites');
  });

  it('prefixes file name to suite name', () => {
    const output = multiReport(multiResult, 'junit');
    expect(output).toContain('auth.tat.json / Auth Suite');
    expect(output).toContain('users.tat.json / User CRUD');
  });

  it('includes failure element for failed test', () => {
    const output = multiReport(multiResult, 'junit');
    expect(output).toContain('<failure');
    expect(output).toContain('$status == 204');
  });
});

describe('multiReport — file errors', () => {
  const withErrors: MultiRunResult = {
    ...multiResult,
    errors: [{ file: 'broken.tat.yml', error: 'Schema validation failed: <bad> & "key"' }],
  };

  it('lists errored files and counts them in the console summary', () => {
    const output = multiReport(withErrors, 'console');
    expect(output).toContain('broken.tat.yml');
    expect(output).toContain('Schema validation failed');
    expect(output).toContain('1 file error');
  });

  it('includes errors in JSON output', () => {
    const parsed = JSON.parse(multiReport(withErrors, 'json'));
    expect(parsed.errors).toEqual(withErrors.errors);
  });

  it('emits an escaped <error> testcase per errored file in JUnit output', () => {
    const output = multiReport(withErrors, 'junit');
    expect(output).toContain('errors="1"');
    expect(output).toContain('<testsuite name="broken.tat.yml" tests="1" failures="0" errors="1"');
    expect(output).toContain('<error message="Schema validation failed: &lt;bad&gt; &amp; &quot;key&quot;">');
  });

  it('keeps the JUnit report parseable when a file error contains ANSI/control characters', () => {
    const output = multiReport({
      ...multiResult,
      errors: [{ file: 'colored\u0007.tat.yml', error: '\u001B[31msetup failed\u001B[0m\u0000' }],
    }, 'junit');

    expectOnlyXml10Chars(output);
    expect(output).toContain('<error message="setup failed">setup failed</error>');
    expect(output).toContain('<testsuite name="colored.tat.yml"');
  });

  it('omits the errors attribute and key when there are no file errors', () => {
    expect(multiReport(multiResult, 'junit')).not.toContain('errors=');
    expect(JSON.parse(multiReport(multiResult, 'json'))).not.toHaveProperty('errors');
  });
});

describe('liveFileHeader', () => {
  it('includes file name', () => {
    const output = liveFileHeader('auth.tat.json');
    expect(output).toContain('auth.tat.json');
  });
});

describe('liveTestResult', () => {
  it('shows actual values and response status', () => {
    const output = liveTestResult({
      name: 'Get user',
      passed: false,
      assertions: [
        { expr: '$status == 200', passed: false, actual: [{ operand: '$status', value: 500 }] },
      ],
      durationMs: 25,
      responseStatus: 500,
    });

    expect(output).toContain('actual: $status=500');
    expect(output).toContain('Response status:');
    expect(output).toContain('500');
  });
});

describe('report - MCP results', () => {
  // An MCP test can carry both an error (tool-error mismatch) and assertion results, and its
  // opted-in body is the raw MCP result with no HTTP status or headers.
  const mcpResult: RunResult = {
    suites: [
      {
        name: 'MCP tools',
        tags: [],
        tests: [
          {
            name: 'Tool error',
            passed: false,
            assertions: [
              { expr: 'isError == true', passed: true },
              { expr: "content.text == 'nope'", passed: false, actual: [{ operand: 'content.text', value: 'boom <&> "x"' }] },
            ],
            durationMs: 12,
            error: 'Tool returned an error result (isError: true).',
            responseBody: { isError: true, content: [{ type: 'text', text: 'boom <&> "x"' }] },
          },
        ],
      },
    ],
    total: 1,
    passed: 0,
    failed: 1,
    skipped: 0,
    durationMs: 15,
  };

  it('shows the error, the failed assertions and the result body in console output', () => {
    const output = report(mcpResult, 'console');

    expect(output).toContain('Tool returned an error result (isError: true).');
    expect(output).toContain("content.text == 'nope'");
    expect(output).not.toContain('isError == true');
    expect(output).toContain('Response body:');
    expect(output).not.toContain('Response status:');
    expect(output).not.toContain('Response headers:');
    expect(liveTestResult(mcpResult.suites[0].tests[0])).toContain("content.text == 'nope'");
  });

  it('keeps the JSON output parseable with the raw result as responseBody', () => {
    const parsed = JSON.parse(report(mcpResult, 'json'));

    expect(parsed.suites[0].tests[0].responseBody).toEqual(mcpResult.suites[0].tests[0].responseBody);
    expect(parsed.suites[0].tests[0]).not.toHaveProperty('responseStatus');
  });

  it('writes the error and failed assertions into one well-formed JUnit failure', () => {
    const output = report(mcpResult, 'junit');

    expect(XMLValidator.validate(output)).toBe(true);
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(output);
    const failure = xml.testsuites.testsuite.testcase.failure;
    expect(failure.message).toContain('Tool returned an error result (isError: true).');
    expect(failure.message).toContain("content.text == 'nope'");
    expect(failure['#text']).toContain('boom <&>');
  });
});
