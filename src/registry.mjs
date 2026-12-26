import { isName, isObject, isTool, ToolError } from './shared.mjs';

export function metaTools() {
  return [
    {
      name: 'mcp_search',
      description: 'Find permitted tools by name or keywords. Returns qualified names and input schemas.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 160 },
          limit: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
        },
        required: ['query'], additionalProperties: false,
      },
    },
    {
      name: 'mcp_invoke',
      description: 'Call one server.tool from mcp_search with its arguments.',
      inputSchema: {
        type: 'object',
        properties: { tool: { type: 'string', maxLength: 193 }, arguments: { type: 'object' } },
        required: ['tool', 'arguments'], additionalProperties: false,
      },
    },
  ];
}

function words(text) {
  return text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function score(entry, query, terms) {
  if (entry.name === query || entry.short === query) return entry.name === query ? 10000 : 9000;
  let total = 0;
  for (const term of terms) {
    if (entry.keywords.includes(term)) total += 10;
    else if (entry.keywords.some(word => word.startsWith(term))) total += 6;
    else if (entry.description.includes(term)) total++;
    else return 0;
  }
  return total;
}

function index(server, tools) {
  if (!Array.isArray(tools) || tools.length > 4096) throw new Error('Invalid tool list.');
  const result = new Map();
  for (const tool of tools) {
    if (!isTool(tool?.name) || result.has(tool.name) || tool.inputSchema?.type !== 'object' ||
        (tool.description !== undefined && typeof tool.description !== 'string')) {
      throw new Error('Invalid or duplicate tool.');
    }
    const name = server + '.' + tool.name;
    const description = (tool.description ?? '').slice(0, 2048);
    result.set(tool.name, {
      name: name.toLowerCase(), short: tool.name.toLowerCase(), keywords: words(name),
      description: description.toLowerCase(),
      tool: { name, description, inputSchema: structuredClone(tool.inputSchema) },
    });
  }
  return result;
}

export class ToolRegistry {
  #servers = new Map();

  register(name, upstream) {
    if (!isName(name) || this.#servers.has(name) || typeof upstream?.listTools !== 'function' ||
        typeof upstream.callTool !== 'function') throw new Error('Invalid or duplicate server.');
    const entry = { upstream, pending: null };
    upstream.onChange?.(() => { entry.pending = null; });
    this.#servers.set(name, entry);
    return this;
  }

  async #catalog(name) {
    const entry = this.#servers.get(name);
    if (!entry) throw new ToolError('Tool unavailable or denied.');
    if (!entry.pending) {
      const pending = Promise.resolve().then(() => entry.upstream.listTools()).then(tools => index(name, tools));
      entry.pending = pending;
      pending.catch(() => { if (entry.pending === pending) entry.pending = null; });
    }
    return entry.pending;
  }

  async search(query, { limit = 3, allowed = () => true, discover = () => true } = {}) {
    if (typeof query !== 'string' || !query.trim() || query.length > 160 ||
        !Number.isInteger(limit) || limit < 1 || limit > 10) throw new ToolError('Invalid search query or limit.');
    const terms = [...new Set(words(query))];
    const matches = [];
    let unavailable = 0;
    const servers = [...this.#servers.keys()].filter(discover);
    const normalized = query.trim().toLowerCase();
    // Bound concurrent cold starts even for a large configuration.
    for (let i = 0; i < servers.length; i += 4) {
      const results = await Promise.allSettled(servers.slice(i, i + 4).map(name => this.#catalog(name)));
      for (const result of results) {
        if (result.status === 'rejected') { unavailable++; continue; }
        for (const entry of result.value.values()) {
          if (!allowed(entry.tool.name)) continue;
          const rank = score(entry, normalized, terms);
          if (rank) matches.push({ rank, tool: entry.tool });
        }
      }
    }
    matches.sort((a, b) => b.rank - a.rank || (a.tool.name < b.tool.name ? -1 : 1));
    const tools = structuredClone(matches.slice(0, limit).map(match => match.tool));
    return { tools, ...(unavailable ? { unavailable } : {}) };
  }

  async invoke(name, args) {
    if (typeof name !== 'string' || !name.includes('.') || !isObject(args)) throw new ToolError('Invalid invocation.');
    const server = name.slice(0, name.indexOf('.'));
    const short = name.slice(server.length + 1);
    if (!(await this.#catalog(server)).has(short)) throw new ToolError('Tool unavailable or denied.');
    return this.#servers.get(server).upstream.callTool(short, args);
  }

  async close() {
    await Promise.allSettled([...this.#servers.values()].map(async ({ upstream }) => upstream.close?.()));
    this.#servers.clear();
  }
}
