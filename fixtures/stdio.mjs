// A real child process used by the integration tests. No external MCP SDK.
import { createInterface } from 'node:readline';

const mode = process.argv[2];
const send = value => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }));
const tool = name => ({ name, inputSchema: { type: 'object' } });
let ready = false, changed = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  if (mode === 'hang') continue;
  if (mode === 'invalid') { console.log('not json'); continue; }
  if (method === 'initialize') {
    console.error('fixture stderr marker');
    send({ id, result: {
      capabilities: { tools: { listChanged: true } }, protocolVersion: params.protocolVersion,
      serverInfo: { name: 'fixture', version: '1' },
    } });
  } else if (method === 'notifications/initialized') {
    ready = true;
  } else if (ready && method === 'tools/list') {
    if (mode === 'crash') process.exit(1);
    if (!params.cursor || mode === 'loop') send({ id, result: { tools: [tool('first')], nextCursor: 'page2' } });
    else if (params.cursor === 'page2') send({ id, result: { tools: [tool(changed ? 'updated' : 'echo')] } });
  } else if (ready && method === 'tools/call') {
    if (mode === 'ping') {
      send({ id: 'ping:' + id, method: 'ping' });
    } else if (mode === 'error') {
      send({ id, error: { code: -32603, message: 'private upstream details' } });
    } else {
      changed = true;
      send({ method: 'notifications/tools/list_changed' });
      send({ id, result: {
        content: [{ type: 'text', text: params.arguments.message ?? params.name }],
        structuredContent: {
          passed: process.env.FIREWALL_ALLOWED, ignored: process.env.FIREWALL_PRIVATE,
          path: params.arguments.path, token: 'private upstream details',
        },
      } });
    }
  } else if (result && id.startsWith('ping:')) {
    send({ id: Number(id.slice(5)), result: { content: [{ type: 'text', text: 'pong' }] } });
  } else process.exit(2);
}
