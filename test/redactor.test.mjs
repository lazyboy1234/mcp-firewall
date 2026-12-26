import test from 'node:test';
import assert from 'node:assert/strict';
import { SecretRedactor } from '../src/index.mjs';

const redact = new SecretRedactor();

test('redacts bearer, basic, assignment, query and API key text', () => {
  for (const source of ['Bearer sample.value-1', 'authorization: bEaReR sample', 'Basic sample==',
    'api_key=sample', 'X-API-Key: sample', 'token="sample value"', '?access_token=sample&other=ok',
    'AWS_SECRET_ACCESS_KEY=sample', 'client_secret: sample']) {
    assert.doesNotMatch(redact.text(source), /sample/);
    assert.match(redact.text(source), /REDACTED/);
  }
});

test('recognizes synthetic AWS, GitHub, OpenAI and Google key shapes', () => {
  const values = ['AKIA', 'ASIA'].map(prefix => prefix + 'X'.repeat(16));
  for (const prefix of ['ghp_', 'gho_', 'ghs_', 'github_pat_', 'sk-', 'sk-proj-', 'sk-svcacct-', 'AIza']) {
    values.push(prefix + 'x'.repeat(32));
  }
  for (const value of values) assert.equal(redact.text('value ' + value), 'value [REDACTED]');
});

test('scrubs nested secrets and object keys without mutating ordinary data', () => {
  const key = 'ghp_' + 'x'.repeat(30);
  const input = { list: [{ apiKey: 'sample', password: 123, aws_secret_access_key: 'sample', db_password: 'sample' }],
    [key]: 'value', count: 5, nested: null, ok: true };
  const output = redact.redact(input);
  assert.doesNotMatch(JSON.stringify(output), /sample|ghp_|123/);
  assert.equal(output.count, 5);
  assert.equal(output.ok, true);
  assert.equal(output.nested, null);
  assert.equal(input.list[0].apiKey, 'sample');
});

test('removes configured and conventional home prefixes while retaining filenames', () => {
  const custom = new SecretRedactor('/data/example');
  const paths = ['data', 'home', 'Users'].map(dir => ['', dir, 'example', 'a.txt'].join('/'));
  for (const path of [...paths, ['C:', 'Users', 'example', 'a.txt'].join('\\')]) {
    const cleaned = custom.text(path);
    assert.match(cleaned, /^~[\\/]a\.txt$/);
  }
});

test('does not erase ordinary prose, counts or public identifiers', () => {
  const result = { text: 'token budget: 12, API documentation', totalTokens: 12, id: 'public', key: 'color' };
  assert.deepEqual(redact.redact(result), result);
});
