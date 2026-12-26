# mcp-firewall

Give an MCP client two tools instead of an entire catalog. `mcp_search` returns the best permitted matches with their input schemas. `mcp_invoke` checks the session's role and arguments before routing a call. Results are redacted on the way back.

**120 tools across 8 servers: 6,603 → 143 upfront tokens (97.83% fewer)** in the [bundled benchmark](#benchmark). Node.js 20+ ESM, TypeScript declarations, MIT, no runtime dependencies.

![Local MCP routing, permission checks and output redaction](assets/mcp-firewall.svg)

## Try it locally

From the repository root, no install or build required:

```sh
node bin/mcp-firewall.mjs check
node bin/mcp-firewall.mjs inspect write                 # no matches
node bin/mcp-firewall.mjs inspect write --role builder  # notes.write
node bin/mcp-firewall.mjs bench --json
node --test
```

Without `--config`, each process gets [two in-memory servers](examples/firewall.yaml) and the `read_only` role. Nothing is persisted. To try the packaged CLI, run `npm pack`, then `npx --offline --package=./mcp-firewall-1.0.0.tgz mcp-firewall inspect read`.

### Connect a client

Add a stdio server in your MCP client. Replace the placeholders with absolute paths. Omit the last four arguments to run the demo instead.

```json
{
  "mcpServers": {
    "firewall": {
      "command": "node",
      "args": ["<repo>/bin/mcp-firewall.mjs", "serve", "--config", "<project>/firewall.yaml", "--role", "read_only"]
    }
  }
}
```

For the demo, call these tools in order:

| Name | Arguments | Result |
|:--|:--|:--|
| `mcp_search` | `{"query":"read","limit":1}` | `notes.read` and its schema |
| `mcp_invoke` | `{"tool":"notes.read","arguments":{"id":"welcome"}}` | `Try searching for tasks.` |
| `mcp_invoke` | `{"tool":"notes.write","arguments":{"id":"welcome","text":"new"}}` | `isError: true` for `read_only` |

Search returns a JSON object in the first MCP text block. Exact names rank above name terms, prefixes and description matches. All search terms must match. The default limit is 3, maximum 10. Knowing a name lets you skip search, **not** policy checks.

## Bring your own servers

Example for an existing local files server. Replace its command, arguments and tool names with yours. Only run configurations and upstream programs you trust.

```yaml
servers:
  files:
    command: node
    args: ["./file-tools.mjs"]
    cwd: "."
    timeoutMs: 15000
    passEnv: []

roles:
  read_only:
    allow: ["files.read_file", "files.list_directory"]
    pathJail: "."
  builder:
    allow: ["files.read_file", "files.list_directory", "files.write_file"]
    deny: ["files.delete*"]
    pathJail: "."
    pathKeys: ["artifact"]
    blockCommands: ["git push"]
    rateLimit:
      max: 30
      windowMs: 60000
  qa:
    allow: ["files.read_*", "files.list_directory"]
    deny: ["files.read_private"]
    pathJail: "."
```

```sh
node bin/mcp-firewall.mjs check --config firewall.yaml
node bin/mcp-firewall.mjs inspect "read file" --config firewall.yaml --role qa --limit 2
node bin/mcp-firewall.mjs serve --config firewall.yaml --role builder
```

- **Format:** JSON or a strict YAML subset. Use two-space indentation, mappings, plain or quoted scalar values, and string lists (JSON arrays or indented `- item` lines). Quote globs. No anchors, aliases, tags or multiline scalars. Unknown options, duplicate keys and invalid roles fail configuration checks.
- **Permissions:** the host selects one role at startup. A tool needs a case-sensitive `server.tool` allow match and no deny match. `*` matches any sequence, `?` one character, including dots. Permissions depend on names, not inferred tool behavior. Use narrow allow lists.
- **Paths:** `cwd` and `pathJail` resolve from the config directory. A jail rewrites recognized paths to absolute paths inside the jail, rejecting parent traversal and symlinks below its root, including dangling links. It checks nested objects and lists. Review the [default fields](src/policy.mjs); add server-specific ones via `pathKeys`. Without a jail paths are unchanged.
- **Commands:** checks `cmd`, `command`, `commands`, `script`, `shell`, `argv` and extra `commandKeys` for destructive patterns. `blockCommands` adds case-insensitive substrings. Key matching ignores case, hyphens and underscores.
- **Rate:** default 60 authorized invocations per role per rolling 60 seconds, in memory. An upstream failure still counts. Search does not consume this quota.
- **Process:** no shell wrapper. Only PATH, HOME, USERPROFILE, SystemRoot, TEMP, TMPDIR and LANG are inherited if present. `passEnv` adds variable **names**, not values. Child stderr is discarded. The default per-request timeout is 15 seconds; calls are not automatically replayed.

### Boundaries

This is an application policy layer, **not an OS sandbox**. Upstreams run with the host user's permissions. A path check cannot prevent a subsequent filesystem race, and named fields cannot constrain arbitrary scripts, URLs or alternate argument encodings. Deny shell and general-purpose execution tools to untrusted roles. Keep upstream credentials least-privileged and use process isolation for untrusted workloads.

Redaction covers common Bearer and Basic credentials, API key assignments, AWS access IDs, GitHub and OpenAI key formats, sensitive object fields and home-directory prefixes. It is best effort, not an inspection of binary, encoded or split secrets. Upstreams still receive the authorized input. Tool descriptions and results remain untrusted content.

## How discovery works

`check` validates configuration without launching anything. `serve` implements the [MCP initialization handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) and [newline-delimited JSON-RPC over stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). It exposes tools only, not resources, prompts, sampling or HTTP.

1. `tools/list` returns two schemas without starting children.
2. The first search loads candidate catalogs in groups of four. A direct invoke loads only its target. Upstreams send their full catalogs locally; only selected schemas enter the client's response.
3. Lists are paginated, cached per process and invalidated on list changes or disconnect. A failed server adds an `unavailable` count without hiding healthy results. `inspect` exits nonzero for partial discovery.
4. Requests on stdin run in order. Frames are limited to 2 MiB. Upstream catalogs are capped at 64 pages, 4,096 tools and 8 MiB per server. EOF closes children.

To embed the server, use `loadServer({ config, role })` or wire a `FirewallServer` to a `PolicyEngine`, `ToolRegistry` and optional `SecretRedactor`. The [typed API](src/index.d.mts) accepts in-process adapters. The raw registry is a routing primitive, not a policy boundary.

## Benchmark

| Upfront tools/list result | Tools | UTF-8 bytes | Bytes / 4 (ceil) | o200k_base tokens |
|:--|--:|--:|--:|--:|
| Eager (8 servers) | 120 | 30064 | 7516 | 6603 |
| Lazy | 2 | 625 | 157 | 143 |

**6460 fewer upfront tokens (97.83%).** The [synthetic fixture](bench/catalog.mjs) has 15 distinct operations per server. Both sides serialize the same compact `{"tools":[...]}` result shape. This measures initial schema exposure only, not a whole conversation, later search results, latency or billed usage.

```sh
node bench/token_savings.mjs              # JSON and Markdown
node bin/mcp-firewall.mjs bench --json
node bin/mcp-firewall.mjs bench --markdown
```

Every run computes byte lengths and the rough bytes/4 estimate. Exact **o200k_base** counts are [recorded with SHA-256 digests](bench/o200k_base.json); the offline runner rejects changed payloads rather than reusing stale counts. See the [JSON](bench/results.json) and [Markdown](bench/results.md) outputs.

<details>
<summary>Independently recount tokens (optional, outside the runtime)</summary>

From the repository root, use a temporary encoder install:

```sh
verify="$(mktemp -d)"
npm install --prefix "$verify" --ignore-scripts --no-save gpt-tokenizer@3.4.0
node --input-type=module - "$verify" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { recount } from './bench/token_savings.mjs';
const modulePath = process.argv[2] + '/node_modules/gpt-tokenizer/esm/encoding/o200k_base.js';
const { encode } = await import(pathToFileURL(modulePath));
const actual = recount(encode);
assert.deepEqual(actual, JSON.parse(readFileSync('bench/o200k_base.json', 'utf8')));
console.log(actual);
JS
```

</details>

## License

[MIT](LICENSE) © 2026 Cody Wong (lazyboy1234).
