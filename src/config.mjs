import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, ConfigError, fields, isName, isObject, stringList } from './shared.mjs';
import { parseConfig } from './yaml.mjs';
import { PolicyEngine } from './policy.mjs';
import { ToolRegistry } from './registry.mjs';
import { StdioUpstream } from './upstream.mjs';
import { demoServer } from './demo.mjs';
import { FirewallServer } from './server.mjs';

const demo = fileURLToPath(new URL('../examples/firewall.yaml', import.meta.url));

function adapter(server, baseDir) {
  if (isObject(server) && Object.hasOwn(server, 'mock')) {
    fields(server, ['mock'], 'mock server');
    check(['notes', 'tasks'].includes(server.mock), 'Invalid mock server.');
    return demoServer(server.mock);
  }
  fields(server, ['command', 'args', 'cwd', 'passEnv', 'timeoutMs'], 'stdio server');
  const { command, args = [], cwd = '.', passEnv = [], timeoutMs = 15000 } = server;
  check(typeof command === 'string' && command.trim() && !command.includes('\0'), 'Expected server command.');
  check(stringList(args) && args.every(arg => !arg.includes('\0')), 'Expected list of arguments.');
  check(typeof cwd === 'string' && cwd, 'Expected cwd.');
  const directory = resolve(baseDir, cwd);
  try { check(statSync(directory).isDirectory(), 'Invalid cwd.'); }
  catch { throw new ConfigError('cwd must be an existing directory.'); }
  check(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 300000, 'Invalid timeoutMs.');
  check(stringList(passEnv) && passEnv.every(key => /^[A-Za-z_]\w*$/.test(key)), 'Invalid passEnv.');
  const env = Object.create(null);
  for (const key of ['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMPDIR', 'LANG', ...passEnv]) {
    if (Object.hasOwn(process.env, key)) env[key] = process.env[key];
  }
  return new StdioUpstream({ command, args, cwd: directory, env, timeoutMs });
}

export function loadServer({ config = demo, role = 'read_only' } = {}) {
  const baseDir = dirname(resolve(config));
  let source;
  try {
    check(statSync(config).size <= 1024 * 1024, 'Config too large.');
    source = readFileSync(config, 'utf8');
  } catch { throw new ConfigError('Cannot read configuration (maximum 1 MiB).'); }
  const options = parseConfig(source);
  fields(options, ['roles', 'servers'], 'configuration');
  check(isObject(options.servers) && Object.keys(options.servers).length > 0 &&
    Object.keys(options.servers).length <= 64, 'Expected 1 to 64 servers.');
  const policy = new PolicyEngine(options.roles, { baseDir });
  const registry = new ToolRegistry();
  for (const [name, server] of Object.entries(options.servers)) {
    check(isName(name), 'Invalid server name.');
    registry.register(name, adapter(server, baseDir));
  }
  return new FirewallServer({ registry, policy, role });
}
