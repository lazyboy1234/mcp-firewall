import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eagerTools } from './catalog.mjs';
import { metaTools } from '../src/registry.mjs';

const snapshot = new URL('./o200k_base.json', import.meta.url);

export function payloads() {
  return { eager: JSON.stringify({ tools: eagerTools() }), lazy: JSON.stringify({ tools: metaTools() }) };
}

const digest = text => createHash('sha256').update(text).digest('hex');

// The separate recount path accepts an independent encoder. Normal runs use
// no network or vocabulary package and refuse stale token counts.
export function recount(encode) {
  return Object.fromEntries(Object.entries(payloads()).map(([key, text]) => [
    key, { sha256: digest(text), tokens: encode(text).length },
  ]));
}

export function benchmark(measurements = JSON.parse(readFileSync(snapshot, 'utf8'))) {
  const inputs = payloads();
  function measure(key) {
    const text = inputs[key];
    const { sha256, tokens } = measurements[key];
    if (digest(text) !== sha256 || !Number.isSafeInteger(tokens) || tokens < 1) {
      throw new Error('Token snapshot mismatch. Recount both payloads.');
    }
    const bytes = Buffer.byteLength(text);
    return { tools: JSON.parse(text).tools.length, bytes, estimatedTokens: Math.ceil(bytes / 4), tokens };
  }
  const eager = measure('eager'), lazy = measure('lazy');
  const servers = new Set(eagerTools().map(tool => tool.name.split('.')[0])).size;
  const savedTokens = eager.tokens - lazy.tokens;
  const savingsPercent = Number((100 * savedTokens / eager.tokens).toFixed(2));
  return { servers, encoding: 'o200k_base', eager, lazy, savedTokens, savingsPercent };
}

export function markdown(result) {
  const row = (label, data) => '| ' + [label, data.tools, data.bytes, data.estimatedTokens, data.tokens].join(' | ') + ' |';
  return [
    '| Upfront tools/list result | Tools | UTF-8 bytes | Bytes / 4 (ceil) | o200k_base tokens |',
    '|:--|--:|--:|--:|--:|',
    row('Eager (' + result.servers + ' servers)', result.eager),
    row('Lazy', result.lazy),
    '',
    '**' + result.savedTokens + ' fewer upfront tokens (' + result.savingsPercent + '%).**',
  ].join('\n');
}

export function report(format) {
  const result = benchmark();
  const json = JSON.stringify(result, null, 2);
  if (format === '--json') return json;
  if (format === '--markdown') return markdown(result);
  if (format !== undefined) throw new Error('Expected --json or --markdown');
  return json + '\n\n' + markdown(result);
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  console.log(report(process.argv[2]));
}
