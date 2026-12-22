import { describe, expect, it } from 'vitest';
import { parseEnvFileContent, parseTatFileContent, validateTatFile } from '../src/index.js';

const SECRET = 'sk-live-DUMMY-SECRET-123';

function errorOf(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the call to throw');
}

describe('secret-safe parse diagnostics', () => {
  describe('JSON test files', () => {
    it.each([
      ['unquoted value (V8 quotes a snippet)', `{"suites": [], "apiKey": ${SECRET}}`, 'unexpected token'],
      ['trailing comma', `{"apiKey": "${SECRET}",}`, 'expected double-quoted property name at line 1, column'],
      ['raw control character in a string', `{"apiKey": "${SECRET}\u0001"}`, 'bad control character in string literal at line 1, column'],
      ['data after the document', `{"a": 1} ${SECRET}`, 'unexpected non-whitespace character after JSON at line 1, column 10'],
      ['truncated document', `{"apiKey": "${SECRET}"`, "expected ',' or '}' after property value at line 1, column"],
    ])('%s: names file and position, never the content', (_label, raw, expected) => {
      const error = errorOf(() => parseTatFileContent('secrets.tat.json', raw));

      expect(error.message).toMatch(/^Invalid JSON in secrets\.tat\.json: /);
      expect(error.message).toContain(expected);
      expect(error.message).not.toContain(SECRET);
      expect(error.message).not.toContain('sk-live');
    });

    it('reports line and column on multi-line files', () => {
      const raw = `{\n  "env": {\n    "token": "${SECRET}",\n  }\n}`;
      const error = errorOf(() => parseTatFileContent('multi.tat.json', raw));

      expect(error.message).toContain('at line 4, column 3');
      expect(error.message).not.toContain(SECRET);
    });
  });

  describe('YAML test files', () => {
    it('describes a duplicate key (the reported repro) by kind and position only', () => {
      const raw = `env: {token: ${SECRET}, token: foo}\nsuites: []\n`;
      const error = errorOf(() => parseTatFileContent('dup.tat.yml', raw));

      expect(error.message).toBe('Invalid YAML in dup.tat.yml: duplicate key at line 1, column 40');
    });

    it.each([
      ['nested mapping in compact mapping', `suites:\n  - name: S\n    token: ${SECRET} : bad\n`],
      ['unterminated flow sequence', `token: ${SECRET}\nsuites: [\n`],
      ['bad indentation', `env:\n  token: ${SECRET}\n bad: 1\n`],
    ])('%s: no source excerpt', (_label, raw) => {
      const error = errorOf(() => parseTatFileContent('broken.tat.yaml', raw));

      expect(error.message).toMatch(/^Invalid YAML in broken\.tat\.yaml: [a-z ]+ at line \d+, column \d+$/);
      expect(error.message).not.toContain(SECRET);
    });
  });

  describe('env files', () => {
    it('does not echo a dotenv-style file (the reported repro)', () => {
      const error = errorOf(() => parseEnvFileContent('/project/.env.json', 'TOKEN=TESTSECRET\n'));

      expect(error.message).toBe('Invalid JSON in env file /project/.env.json: unexpected token');
      expect(error.message).not.toContain('TESTSECRET');
    });

    it('gives a position for structural JSON errors', () => {
      const error = errorOf(() => parseEnvFileContent('env.json', `{\n  "TOKEN": "${SECRET}",\n}`));

      expect(error.message).toContain('Invalid JSON in env file env.json: expected double-quoted property name at line 3, column 1');
      expect(error.message).not.toContain(SECRET);
    });

    it('still parses valid env files', () => {
      expect(parseEnvFileContent('env.json', '{"TOKEN":"x"}')).toEqual({ TOKEN: 'x' });
    });
  });

  describe('schema validation', () => {
    it('does not echo an invalid method value', () => {
      const result = validateTatFile({
        suites: [{ name: 'S', tests: [{ name: 'T', method: SECRET, url: 'https://x.test' }] }],
      });

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error).toContain('Invalid method. Expected one of: GET, POST, PUT, PATCH, DELETE, HEAD');
      expect(result.error).not.toContain(SECRET);
    });
  });
});
