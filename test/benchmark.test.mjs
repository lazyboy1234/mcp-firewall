import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eagerTools } from '../bench/catalog.mjs';
import { benchmark, markdown, payloads } from '../bench/token_savings.mjs';
import { metaTools } from '../src/index.mjs';

const read = file => readFileSync(new URL('../bench/' + file, import.meta.url), 'utf8');

test('fixture has eight independent catalogs of fifteen unique tools', () => {
  const tools = eagerTools();
  assert.equal(new Set(tools.map(t => t.name)).size, 120);
  const counts = new Map();
  for (const { name, inputSchema } of tools) {
    const [server] = name.split('.');
    counts.set(server, (counts.get(server) ?? 0) + 1);
    assert.equal(inputSchema.type, 'object');
    for (const key of inputSchema.required) assert.ok(Object.hasOwn(inputSchema.properties, key));
  }
  assert.equal(counts.size, 8);
  assert.ok([...counts.values()].every(n => n === 15));
});

test('benchmark uses the actual tools/list shape and exact UTF-8 sizes', () => {
  const input = payloads();
  assert.equal(input.lazy, JSON.stringify({ tools: metaTools() }));
  assert.equal(input.eager, JSON.stringify({ tools: eagerTools() }));
  const result = benchmark();
  for (const key of ['eager', 'lazy']) {
    assert.equal(result[key].bytes, new TextEncoder().encode(input[key]).length);
    assert.equal(result[key].estimatedTokens, Math.ceil(result[key].bytes / 4));
  }
});

test('token counts are bound to payload digests, not accepted after input drift', () => {
  const counts = JSON.parse(read('o200k_base.json'));
  counts.lazy.sha256 = counts.eager.sha256;
  assert.throws(() => benchmark(counts), /mismatch/);
});

test('reports match the independently tokenized fixture and exceed the upfront target', () => {
  const result = benchmark();
  assert.equal(result.eager.tokens, 6603);
  assert.equal(result.lazy.tokens, 143);
  assert.equal(result.savedTokens, 6603 - 143);
  assert.equal(result.savingsPercent, Math.round(10000 * (1 - 143 / 6603)) / 100);
  assert.ok(result.savingsPercent > 80);
  assert.deepEqual(result, JSON.parse(read('results.json')));
  assert.equal(markdown(result) + '\n', read('results.md'));
});

test('CLI and direct runner emit identical deterministic reports', () => {
  const cli = fileURLToPath(new URL('../bin/mcp-firewall.mjs', import.meta.url));
  const script = fileURLToPath(new URL('../bench/token_savings.mjs', import.meta.url));
  const run = args => execFileSync(process.execPath, args, { encoding: 'utf8' }).replaceAll('\r\n', '\n');
  assert.equal(run([cli, 'bench', '--json']), read('results.json'));
  assert.equal(run([cli, 'bench', '--markdown']), read('results.md'));
  assert.equal(run([cli, 'bench']), run([script]));
});

test('the optional recount can import the runner from a stdin script without printing a report', () => {
  const runner = new URL('../bench/token_savings.mjs', import.meta.url);
  const input = 'import { recount } from ' + JSON.stringify(runner.href) + '; console.log(typeof recount);';
  const output = execFileSync(process.execPath, ['--input-type=module', '-'], { input, encoding: 'utf8' });
  assert.equal(output.trim(), 'function');
});
