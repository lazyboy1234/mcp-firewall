import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../src/index.mjs';

const cli = fileURLToPath(new URL('../bin/mcp-firewall.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('../fixtures/stdio.mjs', import.meta.url));
const run = (args, input = '') => spawnSync(process.execPath, [cli, ...args], {
  encoding: 'utf8', timeout: 10000, input,
  env: { ...process.env, FIREWALL_ALLOWED: 'sentinel', FIREWALL_PRIVATE: 'never forwarded' },
});

function setup(t, mode = 'ok') {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'firewall-cli-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = join(directory, 'config.json');
  const upstream = {
    command: process.execPath, args: [fixture, mode], passEnv: ['FIREWALL_ALLOWED'],
    timeoutMs: mode === 'hang' ? 200 : 3000,
  };
  const options = {
    servers: { fixture: upstream, notes: { mock: 'notes' } },
    roles: { read_only: { allow: ['fixture.*', 'notes.read'], pathJail: '.' } },
  };
  writeFileSync(config, JSON.stringify(options));
  return { directory, config, options };
}

function serve(config) {
  const messages = [
    { id: 1, method: 'initialize', params: {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
    } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'mcp_search', arguments: { query: 'fixture' } } },
    { id: 4, method: 'tools/call', params: { name: 'mcp_invoke', arguments: {
      tool: 'fixture.echo', arguments: { message: 'Bearer sample', path: 'child' },
    } } },
    { id: 5, method: 'tools/call', params: { name: 'mcp_search', arguments: { query: 'fixture' } } },
  ];
  const input = messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n';
  const result = run(['serve', '--config', config], input);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /sample|private upstream details|never forwarded/);
  const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(reply => reply.id), [1, 2, 3, 4, 5]);
  return replies.map(reply => reply.result);
}

test('YAML subset handles comments, quoted hashes, block sequences and JSON arrays', () => {
  const data = parseConfig('roles:\n  qa:\n    allow:\n      - "files.*" # comment\n    deny: ["a.#"]\n');
  assert.deepEqual(data.roles.qa.allow, ['files.*']);
  assert.deepEqual(data.roles.qa.deny, ['a.#']);
});

test('config parsing rejects duplicate keys, bad indentation, ambiguous scalars and tags', () => {
  for (const value of ['{"a":1,"\\u0061":2}', 'a: 1\na: 2', 'a:\n   b: 3', 'a: &anchor', 'a: !include x',
    'a: *alias', 'a: [missing]', 'a:\n\tb: 3', 'a:\n  b: 4\n c: 5']) assert.throws(() => parseConfig(value));
});

test('offline check validates all roles and does not require a runnable command', t => {
  const { config, options } = setup(t);
  options.servers.fixture.command = 'missing-executable-123';
  writeFileSync(config, JSON.stringify(options));
  assert.equal(run(['check', '--config', config]).status, 0);
  options.roles.other = { allow: [], deny: 'not-a-list' };
  writeFileSync(config, JSON.stringify(options));
  assert.notEqual(run(['check', '--config', config]).status, 0);
});

test('CLI rejects unknown roles, invalid flags and broken configuration without echoing inputs', t => {
  const { config } = setup(t);
  writeFileSync(config, '{password: "sample"}');
  for (const args of [['check', '--role', 'sample'], ['serve', '--sample'], ['check', '--config', config],
    ['inspect', 'docs', '--limit', '11'], ['bench', '--sample']]) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /sample/);
  }
});

test('inspect uses the same role as serve and returns JSON', () => {
  assert.deepEqual(JSON.parse(run(['inspect', 'write']).stdout).tools, []);
  const tools = JSON.parse(run(['inspect', 'write', '--role', 'builder']).stdout).tools;
  assert.equal(tools[0].name, 'notes.write');
});

test('real stdio multiplexing paginates, forwards only selected env, jails paths and invalidates lists', t => {
  const { config, directory } = setup(t);
  const [, list, first, call, second] = serve(config);
  assert.equal(list.tools.length, 2);
  const names = result => JSON.parse(result.content[0].text).tools.map(tool => tool.name);
  assert.deepEqual(names(first), ['fixture.echo', 'fixture.first']);
  assert.deepEqual(names(second), ['fixture.first', 'fixture.updated']);
  assert.equal(call.structuredContent.passed, 'sentinel');
  assert.equal(call.structuredContent.ignored, undefined);
  assert.equal(call.structuredContent.token, '[REDACTED]');
  assert.equal(call.structuredContent.path, join(directory, 'child'));
  assert.match(call.content[0].text, /REDACTED/);
});

test('upstream ping requests are answered locally, not passed to the client', t => {
  const { config } = setup(t, 'ping');
  assert.equal(serve(config)[3].content[0].text, 'pong');
});

test('upstream protocol errors do not reflect private messages', t => {
  const { config } = setup(t, 'error');
  assert.equal(serve(config)[3].isError, true);
});

for (const mode of ['loop', 'invalid', 'crash', 'hang']) {
  test('partial discovery reports and isolates upstream failure: ' + mode, t => {
    const { config } = setup(t, mode);
    const result = run(['inspect', 'read', '--config', config]);
    assert.equal(result.status, 1);
    const found = JSON.parse(result.stdout);
    assert.equal(found.unavailable, 1);
    assert.equal(found.tools[0].name, 'notes.read');
  });
}
