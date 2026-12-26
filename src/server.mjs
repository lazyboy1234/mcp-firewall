import { frames, writeFrame } from './framing.mjs';
import { metaTools } from './registry.mjs';
import { SecretRedactor } from './redactor.mjs';
import { check, isObject, isId, protocols, textResult, ToolError, version } from './shared.mjs';

function error(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function only(args, keys) {
  return isObject(args) && Object.keys(args).every(key => keys.includes(key));
}

export class FirewallServer {
  #registry;
  #policy;
  #role;
  #redactor;
  #state = 'new';

  constructor({ registry, policy, role, redactor = new SecretRedactor() }) {
    check(policy.hasRole(role), 'Unknown role.');
    this.#registry = registry;
    this.#policy = policy;
    this.#role = role;
    this.#redactor = redactor;
  }

  async search(query, limit) {
    const results = await this.#registry.search(query, {
      limit,
      discover: server => this.#policy.mayDiscover(this.#role, server),
      allowed: tool => this.#policy.allows(this.#role, tool),
    });
    results.tools = results.tools.map(({ name, description, inputSchema }) => ({
      name: this.#redactor.text(name),
      description: this.#redactor.text(description),
      inputSchema: this.#redactor.schema(inputSchema),
    }));
    return results;
  }

  async #call(name, args) {
    if (name === 'mcp_search') {
      if (!only(args, ['query', 'limit'])) throw new ToolError('Expected query and optional limit.');
      return textResult(JSON.stringify(await this.search(args.query, args.limit)));
    }
    if (!only(args, ['tool', 'arguments'])) throw new ToolError('Expected tool and arguments.');
    const checked = this.#policy.authorize(this.#role, args.tool, args.arguments);
    const result = await this.#registry.invoke(args.tool, checked);
    if (!Array.isArray(result?.content) || !result.content.every(block => typeof block?.type === 'string')) {
      throw new ToolError('Invalid upstream result.');
    }
    return this.#redactor.redact(result);
  }

  async handle(message) {
    const { id, method, params = {} } = message ?? {};
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof method !== 'string' ||
        (id !== undefined && !isId(id))) return error(null, -32600, 'Invalid Request');
    if (id === undefined) {
      if (method === 'notifications/initialized' && this.#state === 'negotiated') this.#state = 'ready';
      return;
    }
    const ok = result => ({ jsonrpc: '2.0', id, result });
    const invalid = () => error(id, -32602, 'Invalid params');
    if (!isObject(params)) return invalid();
    if (method === 'ping') return ok({});
    if (method === 'initialize') {
      if (this.#state !== 'new') return error(id, -32600, 'Already initialized');
      if (typeof params.protocolVersion !== 'string' || !isObject(params.capabilities) ||
          typeof params.clientInfo?.name !== 'string' || typeof params.clientInfo?.version !== 'string') return invalid();
      this.#state = 'negotiated';
      return ok({
        protocolVersion: protocols.includes(params.protocolVersion) ? params.protocolVersion : protocols[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mcp-firewall', version },
      });
    }
    if (this.#state !== 'ready') return error(id, -32002, 'Server not initialized');
    if (method === 'tools/list') return params.cursor === undefined ? ok({ tools: metaTools() }) : invalid();
    if (method !== 'tools/call') return error(id, -32601, 'Method not found');
    if (!['mcp_search', 'mcp_invoke'].includes(params.name) || !isObject(params.arguments)) return invalid();
    try {
      return ok(await this.#call(params.name, params.arguments));
    } catch (cause) {
      const reason = cause instanceof ToolError ? this.#redactor.text(cause.message) : 'Upstream unavailable.';
      return ok({ ...textResult(reason), isError: true });
    }
  }

  async serve(input = process.stdin, output = process.stdout) {
    try {
      for await (const line of frames(input)) {
        let request;
        try {
          if (line === null) throw new Error();
          request = JSON.parse(line);
        } catch {
          await writeFrame(output, error(null, -32700, 'Parse error'));
          continue;
        }
        const response = await this.handle(request);
        if (response === undefined) continue;
        try { await writeFrame(output, response); }
        catch (cause) {
          if (!(cause instanceof RangeError)) throw cause;
          const id = typeof response.id === 'string' && response.id.length > 1024 ? null : response.id;
          await writeFrame(output, error(id, -32603, 'Response too large'));
        }
      }
    } finally { await this.close(); }
  }

  close() { return this.#registry.close(); }
}
