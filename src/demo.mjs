import { textResult } from './shared.mjs';

function tool(name, description, ...fields) {
  return {
    name, description,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(fields.map(key => [key, { type: 'string', minLength: 1 }])),
      required: fields, additionalProperties: false,
    },
  };
}

// Session-local stores: no filesystem or network side effects.
export function demoServer(kind) {
  const notes = kind === 'notes';
  const store = new Map(notes ? [['welcome', 'Try searching for tasks.']] : [['review', 'open']]);
  const tools = notes ? [
    tool('list', 'List note IDs.'),
    tool('read', 'Read a note by ID.', 'id'),
    tool('write', 'Save a note in memory.', 'id', 'text'),
  ] : [
    tool('list', 'List tasks and their status.'),
    tool('complete', 'Mark an existing task complete.', 'id'),
  ];
  function fail() { return { ...textResult('Invalid arguments or missing item.'), isError: true }; }
  return {
    listTools: () => tools,
    callTool(name, args) {
      const fields = tools.find(tool => tool.name === name)?.inputSchema.required;
      if (!fields || fields.length !== Object.keys(args).length ||
          fields.some(key => typeof args[key] !== 'string' || !args[key])) return fail();
      if (name === 'list') return textResult(JSON.stringify(notes ? [...store.keys()] : Object.fromEntries(store)));
      if (name === 'write') store.set(args.id, args.text);
      if (!store.has(args.id)) return fail();
      if (name === 'complete') store.set(args.id, 'done');
      return textResult(store.get(args.id));
    },
  };
}
