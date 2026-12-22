import { describe, expect, it } from 'vitest';
import { isMcpTatFile, validateTatFile } from '../src/testFileSchema';

const mcpFile = (test: Record<string, unknown>, mcp: unknown = { url: 'http://127.0.0.1:1/mcp' }) => ({
  mcp,
  suites: [{ name: 'S', tests: [{ name: 'T', ...test }] }],
});

function errorOf(content: unknown): string {
  const result = validateTatFile(content);
  if (result.success) throw new Error('expected validation to fail');
  return result.error;
}

describe('validateTatFile — HTTP test files', () => {
  it('still accepts an HTTP file and reports it as not MCP', () => {
    const result = validateTatFile({
      suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'http://x.test' }] }],
    });

    expect(result.success).toBe(true);
    if (result.success) expect(isMcpTatFile(result.data)).toBe(false);
  });

  it('rejects an MCP method with a hint to add the mcp object', () => {
    const error = errorOf({
      suites: [{ name: 'S', tests: [{ name: 'T', method: 'tools/call', params: { name: 'echo' } }] }],
    });

    expect(error).toContain('MCP method used in an HTTP test file. Add a root "mcp" object');
  });

  it('rejects MCP-only keys by name', () => {
    const error = errorOf({
      suites: [{ name: 'S', tests: [{ name: 'T', method: 'GET', url: 'u', params: { name: 'echo' }, expectError: true }] }],
    });

    expect(error).toContain("MCP-only key is not allowed in an HTTP test file");
    expect(error).toContain("'params', 'expectError'");
  });
});

describe('validateTatFile — MCP test files', () => {
  it('accepts tools/list and tools/call tests and defaults the transport', () => {
    const result = validateTatFile({
      $schema: 'https://example.test/schema.json',
      env: { token: 't' },
      timeout: 5000,
      mcp: { url: '{{mcpUrl}}', headers: { Authorization: 'Bearer {{token}}' }, 'x-note': 'kept' },
      'x-anchors': {},
      suites: [{
        name: 'S',
        tags: ['smoke'],
        tests: [
          { name: 'list', method: 'tools/list' },
          { name: 'page', method: 'tools/list', params: { cursor: '{{cursor}}' }, response: { body: true } },
          {
            name: 'call',
            method: 'tools/call',
            params: { name: 'echo', arguments: { nested: { a: [1, 2] } } },
            expectError: false,
            assert: ['isError is null'],
            capture: { id: 'structuredContent.id' },
            response: true,
            skip: false,
            timeout: 1000,
            'x-owner': 'me',
          },
        ],
      }],
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.warnings).toEqual([]);
    expect(isMcpTatFile(result.data)).toBe(true);
    if (isMcpTatFile(result.data)) {
      expect(result.data.mcp.transport).toBe('streamable-http');
      expect(result.data.suites[0].tests[0].assert).toEqual([]);
    }
  });

  it('warns about (but allows) unknown top-level keys, like HTTP files do', () => {
    const result = validateTatFile({ ...mcpFile({ method: 'tools/list' }), anchors: {} });

    expect(result.success).toBe(true);
    if (result.success) expect(result.warnings).toHaveLength(1);
  });

  it.each([
    ['a missing url', mcpFile({ method: 'tools/list' }, { transport: 'streamable-http' }), 'mcp.url: Required'],
    ['an empty url', mcpFile({ method: 'tools/list' }, { url: '' }), 'mcp.url: MCP url must not be empty'],
    ['a non-object mcp value', mcpFile({ method: 'tools/list' }, 'http://x.test/mcp'), 'mcp: Expected object'],
    ['a null mcp value', mcpFile({ method: 'tools/list' }, null), 'mcp: Expected object'],
    ['an unknown transport', mcpFile({ method: 'tools/list' }, { transport: 'stdio', url: 'u' }), 'Unsupported MCP transport. Expected: streamable-http'],
    ['an unknown mcp key', mcpFile({ method: 'tools/list' }, { url: 'u', header: {} }), "mcp: Unrecognized key(s) in object: 'header'"],
    ['non-string mcp headers', mcpFile({ method: 'tools/list' }, { url: 'u', headers: { a: 1 } }), 'mcp.headers.a'],
    ['an unsupported MCP method', mcpFile({ method: 'resources/list' }), 'Unsupported MCP method. Expected one of: tools/list, tools/call'],
    ['an HTTP method', mcpFile({ method: 'GET' }), 'HTTP method used in an MCP test file'],
    ['HTTP-only keys', mcpFile({ method: 'tools/list', url: 'u', headers: {}, body: {} }), "HTTP-only key is not allowed in an MCP test file: 'url', 'headers', 'body'"],
    ['tools/call without params', mcpFile({ method: 'tools/call' }), 'params: tools/call requires params with a tool name'],
    ['a missing tool name', mcpFile({ method: 'tools/call', params: { arguments: {} } }), 'params.name: Required'],
    ['an empty tool name', mcpFile({ method: 'tools/call', params: { name: '' } }), 'params.name: Tool name must not be empty'],
    ['a non-string tool name', mcpFile({ method: 'tools/call', params: { name: 7 } }), 'params.name: Expected string'],
    ['array arguments', mcpFile({ method: 'tools/call', params: { name: 'echo', arguments: [1] } }), 'params.arguments: Expected object, received array'],
    ['string arguments', mcpFile({ method: 'tools/call', params: { name: 'echo', arguments: 'x' } }), 'params.arguments: Expected object'],
    ['non-object params', mcpFile({ method: 'tools/call', params: 'echo' }), 'params: Expected object'],
    ['an unknown tools/call param', mcpFile({ method: 'tools/call', params: { name: 'echo', args: {} } }), "params: Unrecognized key(s) in object: 'args'"],
    ['a tool name on tools/list', mcpFile({ method: 'tools/list', params: { name: 'echo' } }), "params: Unrecognized key(s) in object: 'name'"],
    ['a non-string cursor', mcpFile({ method: 'tools/list', params: { cursor: 3 } }), 'params.cursor: Expected string'],
    ['expectError on tools/list', mcpFile({ method: 'tools/list', expectError: true }), 'expectError: expectError is only valid for tools/call'],
    ['a non-boolean expectError', mcpFile({ method: 'tools/call', params: { name: 'e' }, expectError: 'yes' }), 'expectError: Expected boolean'],
    ['an HTTP status response selector', mcpFile({ method: 'tools/list', response: { status: true } }), 'An MCP result has no HTTP status or headers'],
    ['an HTTP headers response selector', mcpFile({ method: 'tools/list', response: { body: true, headers: true } }), '(not allowed: headers)'],
    ['an unknown response selector', mcpFile({ method: 'tools/list', response: { result: true } }), 'response'],
    ['response: false', mcpFile({ method: 'tools/list', response: false }), 'response'],
    ['a misspelled test key', mcpFile({ method: 'tools/list', asserts: [] }), "Unrecognized key(s) in object: 'asserts'"],
    ['a misspelled suite key', { mcp: { url: 'u' }, suites: [{ name: 'S', tag: [], tests: [] }] }, "Unrecognized key(s) in object: 'tag'"],
  ])('rejects %s', (_name, content, expected) => {
    expect(errorOf(content)).toContain(expected);
  });

  it('never echoes field values in validation errors', () => {
    const secret = 'SECRET-VALUE-IN-FILE';
    const error = errorOf({
      mcp: { transport: secret, url: 'u', headers: { Authorization: 5 } },
      suites: [{ name: 'S', tests: [{ name: 'T', method: secret, params: secret, response: secret }] }],
    });

    expect(error).not.toContain(secret);
  });
});
