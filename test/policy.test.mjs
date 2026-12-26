import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PolicyEngine } from '../src/index.mjs';

const roles = {
  read_only: { allow: ['docs.read*', '*.list'], deny: ['docs.read_private'] },
  builder: { allow: ['*'], deny: ['*.delete', 'internal.*'] },
  qa: { allow: ['test.run_?', 'docs.read'] },
};

test('closed by default, with a separate namespace for each role', () => {
  const policy = new PolicyEngine(roles);
  assert.equal(policy.allows('unknown', 'docs.read'), false);
  assert.equal(policy.allows('read_only', 'docs.write'), false);
  assert.equal(policy.allows('read_only', 'other.list'), true);
  assert.equal(policy.allows('builder', 'docs.write'), true);
  assert.equal(policy.allows('builder', 'write'), false);
  assert.equal(policy.allows('qa', 'test.run_a'), true);
  assert.equal(policy.allows('qa', 'test.run_ab'), false);
});

test('deny beats wildcard allow, including direct invocation', () => {
  const policy = new PolicyEngine(roles);
  for (const [role, name] of [['read_only', 'docs.read_private'], ['builder', 'docs.delete'], ['builder', 'internal.run']]) {
    assert.throws(() => policy.authorize(role, name, {}), /denied/);
  }
});

test('patterns are literal except for * and ?; policy is copied at construction', () => {
  const spec = { allow: ['docs.read'] };
  const policy = new PolicyEngine({ qa: spec });
  spec.allow.push('*');
  assert.equal(policy.allows('qa', 'docsXread.now'), false);
  assert.equal(policy.allows('qa', 'docs.read'), true);
});

test('malformed policies cannot silently relax constraints', () => {
  for (const spec of [
    {}, { allow: '*' }, { allow: [], denny: ['x'] }, { allow: ['^.*'] }, { allow: [], deny: null },
    { allow: [], rateLimit: null }, { allow: [], rateLimit: { max: -1, windowMs: 1 } },
    { allow: [], pathKeys: ['root'] }, { allow: [], pathJail: '.', commandKeys: ['file'] },
    { allow: [], blockCommands: [42] },
  ]) assert.throws(() => new PolicyEngine({ qa: spec }));
});

test('sliding window expires at the boundary; roles have independent quotas', () => {
  let time = 0;
  const spec = { allow: ['*'], rateLimit: { max: 2, windowMs: 100 } };
  const policy = new PolicyEngine({ a: spec, b: spec }, { now: () => time });
  const run = (role = 'a') => policy.authorize(role, 'docs.read', {});
  run();
  time = 51;
  run();
  run('b');
  time = 99;
  assert.throws(() => run(), /Rate limit/);
  time = 100;
  run();
  assert.throws(() => run(), /Rate limit/);
  time = 151;
  run();
  time = 300;
  run();
  run();
  assert.throws(() => run(), /Rate limit/);
});

test('command checks inspect nested values, arrays and custom field names', () => {
  const policy = new PolicyEngine({ qa: {
    allow: ['*'], commandKeys: ['entry_point'], blockCommands: ['git push'], rateLimit: { max: 1, windowMs: 1000 },
  } });
  const run = item => policy.authorize('qa', 'tasks.run', { steps: [item] });
  for (const item of [
    { command: 'echo ok; rm -rf example' }, { argv: ['git', 'reset', '--hard'] }, { cmd: '/bin/rm -f example' },
    { command: 'DROP TABLE example' }, { script: 'echo ok && shutdown' }, { entryPoint: 'GIT PUSH origin' },
    { command: 'git', args: ['reset', '--hard'] }, { cmd: 'git   push' },
    { command: {} }, { cmd: ['echo', 1] }, { shell: 'r"m" sample' },
  ]) assert.throws(() => run(item), /Command blocked/);
  assert.deepEqual(run({ command: 'npm test' }), { steps: [{ command: 'npm test' }] });
});

function jail(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'firewall-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const policy = new PolicyEngine({ qa: { allow: ['fs.*'], pathJail: '.', pathKeys: ['artifact'] } }, { baseDir: root });
  return { root, run: args => policy.authorize('qa', 'fs.write', args) };
}

test('path jail rewrites nested and list arguments without mutating input', t => {
  const { root, run } = jail(t);
  const args = { files: ['a', 'sub/b'], items: [{ artifact: 'c' }], file_path: 'd', content: '../literal' };
  assert.deepEqual(run(args), {
    files: [join(root, 'a'), join(root, 'sub/b')], items: [{ artifact: join(root, 'c') }],
    file_path: join(root, 'd'), content: '../literal',
  });
  assert.equal(args.files[0], 'a');
  assert.equal(run({ path: root }).path, root);
});

test('jail rejects sibling prefixes, traversal, path aliases, null bytes and malformed arrays', t => {
  const { root, run } = jail(t);
  for (const path of ['..', 'a/../file', '../outside', '..\\outside', root + '-sibling', '~/file', 'file:///etc',
    'a\0b', '', 7, {}, ['safe', '../escape'], [['nested']]]) {
    assert.throws(() => run({ nested: { path } }), /jail/);
  }
});

test('jail rejects a symlink parent, a link leaf and a dangling link', t => {
  const { root, run } = jail(t);
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(tmpdir(), join(root, 'out'), type);
  symlinkSync(join(root, 'absent'), join(root, 'broken'), type);
  for (const path of ['out', 'out/new', 'broken', 'broken/new']) assert.throws(() => run({ path }), /jail/);
});

test('a jail root replaced with a link after configuration fails closed', t => {
  const { root } = jail(t);
  const dir = join(root, 'workspace');
  mkdirSync(dir);
  const policy = new PolicyEngine({ qa: { allow: ['fs.*'], pathJail: dir } });
  rmSync(dir, { recursive: true });
  symlinkSync(tmpdir(), dir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => policy.authorize('qa', 'fs.read', { path: 'inside' }), /jail/);
});
