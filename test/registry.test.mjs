import test from 'node:test';
import assert from 'node:assert/strict';
import { ToolRegistry, metaTools } from '../src/index.mjs';

const tool = (name, description = '') => ({ name, description, inputSchema: { type: 'object' } });
const server = listTools => ({ listTools, callTool: (name, args) => ({ name, args }) });

test('register and meta listing do not load any catalogs', () => {
  let calls = 0;
  new ToolRegistry().register('x', server(() => { calls++; return []; }));
  assert.deepEqual(metaTools().map(t => t.name), ['mcp_search', 'mcp_invoke']);
  assert.equal(calls, 0);
});

test('exact names outrank prefixes and descriptions, with deterministic ties', async () => {
  const registry = new ToolRegistry()
    .register('z', server(() => [tool('read'), tool('readFile')]))
    .register('a', server(() => [tool('fetch', 'Read the text'), tool('reader'), tool('read')]));
  const found = await registry.search('read', { limit: 5 });
  assert.deepEqual(found.tools.map(t => t.name), ['a.read', 'z.read', 'z.readFile', 'a.reader', 'a.fetch']);
  assert.equal((await registry.search('z.read')).tools[0].name, 'z.read');
  assert.equal((await registry.search('read file')).tools[0].name, 'z.readFile');
  assert.deepEqual(await registry.search('missing'), { tools: [] });
});

test('filters before limiting, never returns more than ten, never exposes cached references', async () => {
  const registry = new ToolRegistry().register('docs', server(() => [tool('get'), tool('get_file')]));
  const result = await registry.search('get', { limit: 1, allowed: name => name !== 'docs.get' });
  assert.equal(result.tools[0].name, 'docs.get_file');
  result.tools[0].inputSchema.type = 'string';
  assert.equal((await registry.search('file')).tools[0].inputSchema.type, 'object');
  for (const limit of [0, null, 11, 1.5, '2']) await assert.rejects(registry.search('get', { limit }));
  for (const query of [null, '', ' ', 'x'.repeat(161)]) await assert.rejects(registry.search(query));
});

test('concurrent cold searches share one request and a list change invalidates it', async () => {
  let count = 0, invalidate;
  const registry = new ToolRegistry().register('x', {
    ...server(async () => [tool('get_' + ++count)]), onChange: callback => { invalidate = callback; },
  });
  await Promise.all([registry.search('get'), registry.search('get')]);
  assert.equal(count, 1);
  invalidate();
  assert.equal((await registry.search('get')).tools[0].name, 'x.get_2');
});

test('invoke loads only the addressed server and preserves dotted local names', async () => {
  let other = 0;
  const registry = new ToolRegistry()
    .register('a', server(() => [tool('get.item')]))
    .register('b', server(() => { other++; return []; }));
  assert.deepEqual(await registry.invoke('a.get.item', { n: 2 }), { name: 'get.item', args: { n: 2 } });
  await assert.rejects(registry.invoke('a.unknown', {}), /unavailable/);
  assert.equal(other, 0);
});

test('failed or duplicate catalogs are isolated, not cached as successful', async () => {
  let count = 0;
  const registry = new ToolRegistry()
    .register('good', server(() => [tool('get')]))
    .register('flaky', server(() => ++count === 1 ? [tool('get'), tool('get')] : [tool('get')]));
  const one = await registry.search('get');
  assert.equal(one.unavailable, 1);
  assert.equal(one.tools.length, 1);
  assert.equal((await registry.search('get')).tools.length, 2);
  assert.throws(() => registry.register('good', server(() => [])));
  assert.throws(() => registry.register('invalid.name', server(() => [])));
});
