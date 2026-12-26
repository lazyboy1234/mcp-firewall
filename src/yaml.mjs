// Small, fail-closed config dialect: block mappings, scalar sequences and JSON flow arrays.
// Do not silently reinterpret unsupported YAML as a different access policy.
import { check, ConfigError } from './shared.mjs';

function scalar(text) {
  if (text.startsWith('"') || text.startsWith('[')) {
    const value = JSON.parse(text);
    check(typeof value === 'string' || (Array.isArray(value) && value.every(x => typeof x === 'string')),
      'Use quoted strings in flow arrays.');
    return value;
  }
  if (/^'(?:[^']|'')*'$/.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  if (/^-?(?:0|[1-9]\d*)$/.test(text)) return Number(text);
  check(/^[a-zA-Z0-9_./-][\w./*? -]*$/.test(text) && !/^(?:true|false|null)$/i.test(text),
    'Unsupported YAML scalar. Use double quotes.');
  return text;
}

function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote && char === quote) quote = '';
    else if (char === '\\' && quote === '"') i++;
    else if (!quote && (char === '"' || char === "'")) quote = char;
    else if (!quote && char === '#' && (i === 0 || line[i - 1] === ' ')) return line.slice(0, i);
  }
  return line;
}

function yaml(source) {
  const lines = source.split(/\r?\n/).map((raw, index) => {
    const line = stripComment(raw).trimEnd();
    check(!line.includes('\t'), 'Tabs are not supported in YAML.');
    return { indent: line.length - line.trimStart().length, text: line.trimStart(), number: index + 1 };
  }).filter(line => line.text);
  let pos = 0;

  function block(indent, depth) {
    check(depth < 10 && lines[pos]?.indent === indent, 'Invalid YAML indentation or missing value.');
    const sequence = lines[pos].text.startsWith('- ');
    const output = sequence ? [] : Object.create(null);
    while (lines[pos]?.indent === indent) {
      const { text, number } = lines[pos++];
      if (sequence) {
        check(text.startsWith('- '), 'Invalid YAML list at line ' + number);
        output.push(scalar(text.slice(2).trim()));
      } else {
        const match = /^([\w-]+):(?: +(.*))?$/.exec(text);
        check(match && !Object.hasOwn(output, match[1]), 'Invalid or duplicate YAML key at line ' + number);
        const [, key, value] = match;
        output[key] = value ? scalar(value) : block(indent + 2, depth + 1);
      }
    }
    return output;
  }
  const result = block(0, 0);
  check(pos === lines.length, 'Unexpected YAML indentation.');
  return result;
}

function json(source) {
  const parsed = JSON.parse(source);
  // JSON.parse keeps the last duplicate. Reject ambiguity before using the policy.
  const stack = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      check(!stack.at(-1).has(key), 'Duplicate JSON key.');
      stack.at(-1).add(key);
    }
  }
  return parsed;
}

export function parseConfig(source) {
  try {
    check(Buffer.byteLength(source) <= 1024 * 1024, 'Configuration exceeds 1 MiB.');
    return source.trimStart().startsWith('{') ? json(source) : yaml(source);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError('Invalid JSON or YAML syntax.');
  }
}
