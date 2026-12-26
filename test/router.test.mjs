import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, PassThrough } from 'node:stream';
import { FirewallServer, ToolRegistry, PolicyEngine, loadServer, metaTools } from '../src/index.mjs';
import { frames } from '../src/framing.mjs';

const req = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const init = req('initialize', {
  protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tester', version: '1' },
}, 0);
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
const call = (name, args) => req('tools/call', { name, arguments: args });
const invoke = (tool, args = {}) => call('mcp_invoke', { tool, arguments: args });
const text = message => message.result.content[0].text;
async function ready(server = loadServer()) {
  await server.handle(init);
  await server.handle(initialized);
  return server;
}

test('handshake negotiates a supported version and requires initialized before listing', async () => {
  const server = loadServer();
  assert.equal((await server.handle(req('tools/list'))).error.code, -32002);
  const response = await server.handle(init);
  assert.equal(response.id, 0);
  assert.equal(response.result.protocolVersion, init.params.protocolVersion);
  assert.deepEqual(response.result.capabilities, { tools: { listChanged: false } });
  assert.equal((await server.handle(req('tools/list'))).error.code, -32002);
  assert.equal(await server.handle(initialized), undefined);
  assert.deepEqual((await server.handle(req('tools/list'))).result.tools, metaTools());
  assert.equal((await server.handle(init)).error.code, -32600);
});

test('unsupported version gets an alternative; no tools are advertised outside tools/list', async () => {
  const server = loadServer();
  const response = await server.handle(req('initialize', { ...init.params, protocolVersion: 'unknown' }));
  assert.equal(response.result.protocolVersion, '2025-11-25');
  assert.doesNotMatch(JSON.stringify(response), /notes\.read/);
});

test('protocol errors preserve valid IDs and reject direct tool calls', async () => {
  const server = await ready();
  for (const request of [null, [], [init], {}, req('ping', {}, null), req('ping', {}, 1.5)]) {
    assert.equal((await server.handle(request)).error.code, -32600);
  }
  assert.equal((await server.handle(req('other'))).error.code, -32601);
  assert.equal((await server.handle(call('notes.read', {}))).error.code, -32602);
  assert.equal((await server.handle(call('mcp_search', []))).error.code, -32602);
  assert.deepEqual(await server.handle(req('ping', {}, 'id-1')), { jsonrpc: '2.0', id: 'id-1', result: {} });
});

test('notifications do not run tools, produce responses or change stored data', async () => {
  const server = await ready(loadServer({ role: 'builder' }));
  const notification = invoke('notes.write', { id: 'welcome', text: 'bad' });
  delete notification.id;
  assert.equal(await server.handle(notification), undefined);
  assert.match(text(await server.handle(invoke('notes.read', { id: 'welcome' }))), /tasks/);
});

test('a client cannot smuggle a role or target a hidden write tool', async () => {
  const server = await ready();
  assert.deepEqual(JSON.parse(text(await server.handle(call('mcp_search', { query: 'write' })))).tools, []);
  assert.match(text(await server.handle(invoke('notes.write'))), /denied/);
  for (const args of [{ tool: 'notes.write', role: 'builder', arguments: {} }, { tool: 'notes.read' },
    { tool: 'notes.read', arguments: [] }]) {
    assert.equal((await server.handle(call('mcp_invoke', args))).result.isError, true);
  }
});

test('permitted writes persist only in the selected session and results are redacted', async () => {
  const server = await ready(loadServer({ role: 'builder' }));
  const write = await server.handle(invoke('notes.write', { id: 'x', text: 'Bearer sample' }));
  assert.doesNotMatch(text(write), /sample/);
  assert.match(text(await server.handle(invoke('notes.read', { id: 'x' }))), /REDACTED/);
  assert.equal((await (await ready()).handle(invoke('notes.read', { id: 'x' }))).result.isError, true);
  assert.equal(text(await (await ready(loadServer({ role: 'qa' }))).handle(invoke('tasks.complete', { id: 'review' }))), 'done');
});

test('denied requests stop before discovery; search sanitizes schemas and descriptions', async () => {
  let lists = 0, calls = 0;
  const registry = new ToolRegistry().register('svc', {
    listTools() {
      lists++;
      return [{ name: 'read', description: 'Bearer sample', inputSchema: {
        type: 'object', properties: { token: { type: 'string', default: 'sample' } },
      } }];
    },
    callTool() {
      calls++;
      return { isError: true, content: [{ type: 'text', text: '{"password":"sample","n":1}' }] };
    },
  });
  const policy = new PolicyEngine({ qa: { allow: ['svc.read'] } });
  const server = await ready(new FirewallServer({ registry, policy, role: 'qa' }));
  await server.handle(invoke('svc.write'));
  assert.equal(lists + calls, 0);
  const found = await server.handle(call('mcp_search', { query: 'read' }));
  assert.doesNotMatch(text(found), /sample/);
  assert.equal(JSON.parse(text(found)).tools[0].inputSchema.properties.token.type, 'string');
  const response = await server.handle(invoke('svc.read'));
  assert.equal(response.result.isError, true);
  assert.deepEqual(JSON.parse(text(response)), { password: '[REDACTED]', n: 1 });
});

test('search does not launch unrelated or wholly denied upstreams', async () => {
  const listed = [];
  const registry = new ToolRegistry();
  for (const name of ['other', 'staff', 'store', 'notices']) {
    registry.register(name, {
      listTools() { listed.push(name); return [{ name: 'read', inputSchema: { type: 'object' } }]; },
      callTool() { throw new Error(); },
    });
  }
  const policy = new PolicyEngine({ qa: { allow: ['st???.read'], deny: ['staff.*'] } });
  const server = new FirewallServer({ registry, policy, role: 'qa' });
  assert.equal((await server.search('read')).tools[0].name, 'store.read');
  assert.deepEqual(listed, ['store']);
});

test('stdio survives malformed lines, split UTF-8 code points, CRLF and a final unterminated line', async () => {
  const body = '{\n' + [init, initialized, req('ping', {}, 'é'), req('tools/list')].map(x => JSON.stringify(x)).join('\r\n');
  const bytes = Buffer.from(body);
  const output = new PassThrough();
  let buffer = '';
  output.on('data', chunk => { buffer += chunk; });
  await loadServer().serve(Readable.from(Array.from(bytes, byte => Buffer.from([byte]))), output);
  const messages = buffer.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(messages.length, 4);
  assert.equal(messages[0].error.code, -32700);
  assert.equal(messages[1].id, 0);
  assert.equal(messages[2].id, 'é');
  assert.deepEqual(messages[3].result.tools, metaTools());
});

test('oversize and malformed UTF-8 frames are discarded through newline and recover', async () => {
  const result = [];
  const input = Readable.from([Buffer.from('12345'), Buffer.from('abc\nok\n'), Buffer.from([255, 10])]);
  for await (const line of frames(input, 4)) result.push(line);
  assert.deepEqual(result, [null, 'ok', null]);
});
