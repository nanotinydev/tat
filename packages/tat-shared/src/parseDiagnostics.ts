/**
 * Safe descriptions of JSON/YAML parse failures.
 *
 * Parser messages quote the input they failed on: V8's JSON errors include a snippet
 * (`Unexpected token 's', ..."apiKey": sk-live-..." is not valid JSON`) and YAML errors
 * include the offending source line. Test and env files hold tokens, and these messages end
 * up in CI logs and in JSON/JUnit report files, so only the kind of error and its line/column
 * are kept — never input text.
 */

export interface SourceLocation {
  line: number;
  column: number;
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function formatLocation(location: SourceLocation | undefined): string {
  return location ? ` at line ${location.line}, column ${location.column}` : '';
}

/** 1-based line/column of a 0-based character offset. */
export function locationAt(raw: string, offset: number): SourceLocation {
  const before = raw.slice(0, Math.max(0, Math.min(offset, raw.length)));
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

// Parser vocabulary only: words, hyphens, spaces and quoted single punctuation such as ',' or '}'.
const SAFE_JSON_REASON = /^[A-Za-z][A-Za-z \-]*$/;
const QUOTED_PUNCTUATION = /'[^A-Za-z0-9\s']'/g;

/**
 * Describe a JSON.parse failure as e.g. `expected double-quoted property name at line 1, column 8`.
 * Only parser wording and a computed position survive; anything else becomes `syntax error`.
 */
export function describeJsonError(error: unknown, raw: string): string {
  const message = error instanceof Error ? error.message : '';
  const firstLine = message.split('\n')[0];

  let reason: string;
  if (/^Unexpected token\b/.test(firstLine)) {
    // Both V8 forms quote input: "Unexpected token 's', \"...\" is not valid JSON" / "Unexpected token s in JSON ..."
    reason = 'unexpected token';
  } else {
    const candidate = firstLine.split(/ in JSON| at position/)[0].trim();
    const safe = SAFE_JSON_REASON.test(candidate.replace(QUOTED_PUNCTUATION, 'x'));
    reason = safe ? lowerFirst(candidate) : 'syntax error';
  }

  const position = /\bposition (\d+)/.exec(firstLine);
  const location = position ? locationAt(raw, Number(position[1])) : undefined;
  return `${reason}${formatLocation(location)}`;
}

interface YamlErrorShape {
  code?: unknown;
  linePos?: unknown;
}

/** Describe a `yaml` parse failure as e.g. `duplicate key at line 1, column 33`, using its code and position only. */
export function describeYamlError(error: unknown): string {
  const { code, linePos } = (error ?? {}) as YamlErrorShape;
  const reason = typeof code === 'string' && /^[A-Z][A-Z_]*$/.test(code)
    ? code.toLowerCase().replace(/_/g, ' ')
    : 'syntax error';

  const first = Array.isArray(linePos) ? linePos[0] as { line?: unknown; col?: unknown } | undefined : undefined;
  const location = first && typeof first.line === 'number' && typeof first.col === 'number'
    ? { line: first.line, column: first.col }
    : undefined;

  return `${reason}${formatLocation(location)}`;
}
