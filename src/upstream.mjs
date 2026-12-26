import { spawn } from 'node:child_process';
import { frames, writeFrame, maxBytes } from './framing.mjs';
import { isId, isObject, protocols, version } from './shared.mjs';

const failure = () => new Error('Upstream unavailable.');

class Connection {
  #next = 0;
  #pending = new Map();
  #timeout;
  #child;
  #onClose;
  #dead = false;

  constructor({ command, args, cwd, env, timeoutMs }, onClose, onChange) {
    this.#timeout = timeoutMs;
    this.#onClose = onClose;
    const child = this.#child = spawn(command, args, {
      cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    child.on('error', () => this.close());
    child.stdin.on('error', () => this.close());
    this.#read(child.stdout, onChange).catch(() => this.close());
  }

  async #read(stream, onChange) {
    for await (const line of frames(stream)) {
      const msg = JSON.parse(line);
      if (!isObject(msg) || msg.jsonrpc !== '2.0') throw failure();
      if (typeof msg.method === 'string') {
        if (isId(msg.id)) {
          const response = msg.method === 'ping' ? { result: {} }
            : { error: { code: -32601, message: 'Method not found' } };
          await writeFrame(this.#child.stdin, { jsonrpc: '2.0', id: msg.id, ...response });
        } else if (msg.method === 'notifications/tools/list_changed') onChange();
        continue;
      }
      const request = this.#pending.get(msg.id);
      if (!request) continue;
      this.#pending.delete(msg.id);
      clearTimeout(request.timer);
      if (msg.error !== undefined || !isObject(msg.result)) request.reject(failure());
      else request.resolve(msg.result);
    }
    this.close();
  }

  request(method, params) {
    if (this.#dead) return Promise.reject(failure());
    const id = ++this.#next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(), this.#timeout);
      this.#pending.set(id, { resolve, reject, timer });
      writeFrame(this.#child.stdin, { jsonrpc: '2.0', method, params, id }).catch(() => this.close());
    });
  }

  async initialize() {
    const info = await this.request('initialize', {
      protocolVersion: protocols[0], clientInfo: { name: 'mcp-firewall', version }, capabilities: {},
    });
    if (!protocols.includes(info.protocolVersion) || !isObject(info.capabilities?.tools)) throw failure();
    await writeFrame(this.#child.stdin, { jsonrpc: '2.0', method: 'notifications/initialized' });
    return this;
  }

  close() {
    if (this.#dead) return;
    this.#dead = true;
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(failure());
    }
    this.#pending.clear();
    this.#onClose();
    const child = this.#child;
    child.stdin.end();
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const term = setTimeout(() => child.kill('SIGTERM'), 250).unref();
    const kill = setTimeout(() => child.kill('SIGKILL'), 1250).unref();
    child.once('exit', () => { clearTimeout(term); clearTimeout(kill); });
  }
}

export class StdioUpstream {
  #options;
  #connection;
  #ready;
  #invalidate = () => {};

  constructor(options) { this.#options = options; }

  onChange(callback) { this.#invalidate = callback; }

  #connect() {
    if (!this.#connection) {
      const connection = new Connection(this.#options, () => {
        this.#connection = undefined;
        this.#invalidate();
      }, () => this.#invalidate());
      this.#connection = connection;
      this.#ready = connection.initialize().catch(error => { connection.close(); throw error; });
    }
    return this.#ready;
  }

  async listTools() {
    const connection = await this.#connect();
    const tools = [], seen = new Set();
    let cursor, bytes = 0;
    do {
      const page = await connection.request('tools/list', cursor === undefined ? {} : { cursor });
      bytes += Buffer.byteLength(JSON.stringify(page));
      if (!Array.isArray(page.tools) || bytes > 4 * maxBytes || tools.length + page.tools.length > 4096) {
        throw failure();
      }
      tools.push(...page.tools);
      cursor = page.nextCursor;
      if (cursor === undefined) break;
      if (typeof cursor !== 'string' || !cursor || seen.has(cursor) || seen.size >= 63) throw failure();
      seen.add(cursor);
    } while (true);
    return tools;
  }

  async callTool(name, args) {
    // Never reconnect and replay a call: a timed-out write may have happened.
    if (!this.#connection) throw failure();
    return (await this.#ready).request('tools/call', { name, arguments: args });
  }

  close() { this.#connection?.close(); }
}
