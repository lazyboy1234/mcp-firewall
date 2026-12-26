#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { ConfigError, loadServer, ToolError } from '../src/index.mjs';

const usage = [
  'Usage: mcp-firewall serve|check [--config FILE] [--role ROLE]',
  '       mcp-firewall inspect QUERY [--limit 1..10] [--config FILE] [--role ROLE]',
  '       mcp-firewall bench [--json | --markdown]',
  'Without --config, use the bundled in-memory demo. Default role: read_only.',
].join('\n');

async function main([command, ...args]) {
  if (!command || ['help', '--help', '-h'].includes(command)) return console.log(usage);
  if (command === 'bench') {
    if (args.length && (args.length > 1 || !['--json', '--markdown'].includes(args[0]))) throw new ConfigError(usage);
    const { report } = await import('../bench/token_savings.mjs');
    return console.log(report(args[0]));
  }
  if (!['check', 'inspect', 'serve'].includes(command)) throw new ConfigError(usage);
  const options = { config: { type: 'string' }, role: { type: 'string' } };
  if (command === 'inspect') options.limit = { type: 'string' };
  let parsed;
  try { parsed = parseArgs({ args, options, allowPositionals: command === 'inspect' }); }
  catch { throw new ConfigError(usage); }
  const { values, positionals } = parsed;
  if (command === 'inspect' && positionals.length !== 1) throw new ConfigError(usage);
  const server = loadServer(values);
  if (command === 'serve') {
    const stop = () => { process.stdin.destroy(); void server.close(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.stdout.on('error', stop);
    return server.serve();
  }
  try {
    if (command === 'check') return console.log('Configuration valid. No upstream started.');
    const result = await server.search(positionals[0], Number(values.limit ?? 3));
    console.log(JSON.stringify(result, null, 2));
    if (result.unavailable) process.exitCode = 1;
  } finally { await server.close(); }
}

main(process.argv.slice(2)).catch(error => {
  const known = error instanceof ConfigError || error instanceof ToolError;
  console.error(known ? error.message : 'mcp-firewall: operation failed.');
  process.exitCode = 1;
});
