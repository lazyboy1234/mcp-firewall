import { lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { check, fields, isName, isObject, isTool, stringList, ToolError } from './shared.mjs';

const pathFields = ['path', 'paths', 'file', 'files', 'filename', 'filepath', 'filepaths', 'cwd',
  'directory', 'dir', 'root', 'source', 'destination', 'sourcepath', 'targetpath', 'outputpath', 'inputpath'];
const commandFields = ['cmd', 'command', 'commands', 'script', 'shell', 'argv'];
const destructive = /(?:^|[\s;|&(/\\])(?:rm|rmdir|unlink|shred|mkfs(?:\.\w+)?|dd|del|erase|format|sudo|shutdown|reboot|remove-item|git\s+(?:reset\s+--hard|clean)|drop\s+(?:table|database)|truncate\s+table)(?=$|[\s;&|)])/i;
const normalize = key => key.toLowerCase().replace(/[-_]/g, '');

function reject(message) {
  throw new ToolError(message);
}

// Linear-space wildcard matching on short, bounded identifiers. No policy regex evaluation.
function matches(pattern, text) {
  let p = 0, t = 0, star = -1, retry = 0;
  while (t < text.length) {
    if (pattern[p] === '*') {
      star = p++;
      retry = t;
    } else if (pattern[p] === '?' || pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star + 1;
      t = ++retry;
    } else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

function confined(root, value) {
  const fail = () => reject('Path outside jail or unsafe path.');
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value) ||
      /(^|[\\/])\.\.([\\/]|$)/.test(value) || /^~|^[a-z]+:\/\//i.test(value)) fail();
  if (process.platform !== 'win32' && (/\\/.test(value) || /^[a-z]:/i.test(value))) fail();
  if (process.platform === 'win32' && (/^[\\/]{2}/.test(value) || /:/.test(value.slice(2)))) fail();
  const path = resolve(root, value);
  const rel = relative(root, path);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) fail();

  // Reject links, including dangling links, even when the final file is new.
  let cursor = root;
  for (const segment of rel.split(sep)) {
    cursor = join(cursor, segment);
    try {
      const info = lstatSync(cursor, { throwIfNoEntry: false });
      if (!info) break;
      if (info.isSymbolicLink()) fail();
    } catch { fail(); }
  }
  return path;
}

function compile(role, baseDir) {
  fields(role, ['allow', 'deny', 'pathJail', 'pathKeys', 'commandKeys', 'blockCommands', 'rateLimit'], 'role');
  check(Object.hasOwn(role, 'allow'), 'Each role needs an allow list.');
  for (const key of ['allow', 'deny', 'pathKeys', 'commandKeys', 'blockCommands']) {
    if (Object.hasOwn(role, key)) check(stringList(role[key]), key + ' must be a list of nonempty strings.');
  }
  const { allow, deny = [], pathKeys = [], commandKeys = [], blockCommands = [] } = role;
  check([...allow, ...deny].every(rule => /^[\w.*?-]{1,193}$/.test(rule)), 'Invalid tool glob.');
  check([...pathKeys, ...commandKeys].every(key => /^[a-zA-Z0-9_-]+$/.test(key)), 'Invalid argument key.');
  let root;
  if (Object.hasOwn(role, 'pathJail')) {
    check(typeof role.pathJail === 'string' && role.pathJail.length, 'Expected a pathJail directory.');
    try {
      root = realpathSync(resolve(baseDir, role.pathJail));
      check(statSync(root).isDirectory(), 'Invalid jail.');
    } catch { check(false, 'pathJail must be an existing directory.'); }
  }
  check(!pathKeys.length || root, 'pathKeys requires pathJail.');
  const paths = new Set([...pathFields, ...pathKeys.map(normalize)]);
  const commands = new Set([...commandFields, ...commandKeys.map(normalize)]);
  check(!root || ![...commands].some(key => paths.has(key)), 'Conflicting path and command keys.');
  const normalizeCommand = value => value.toLowerCase().replace(/["']/g, '').replace(/\s+/g, ' ').trim();
  const blocked = blockCommands.map(normalizeCommand);
  check(blocked.every(Boolean), 'Empty blocked command.');
  const limit = role.rateLimit === undefined ? { max: 60, windowMs: 60000 } : role.rateLimit;
  fields(limit, ['max', 'windowMs'], 'rateLimit');
  check(Number.isSafeInteger(limit.max) && limit.max > 0 && limit.max <= 100000 &&
    Number.isSafeInteger(limit.windowMs) && limit.windowMs > 0, 'Invalid rateLimit.');

  function visit(value, depth = 0) {
    if (depth === 0 && root) {
      try {
        if (realpathSync(root) !== root || !statSync(root).isDirectory()) throw new Error();
      } catch { reject('Path jail unavailable or changed.'); }
    }
    if (depth > 48) reject('Arguments too deep.');
    if (Array.isArray(value)) return value.map(item => visit(item, depth + 1));
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      const field = normalize(key);
      if (root && paths.has(field)) {
        return [key, Array.isArray(item) ? item.map(path => confined(root, path)) : confined(root, item)];
      }
      if (commands.has(field)) {
        const command = stringList(item) ? item.join(' ') : item;
        if (typeof command !== 'string' || !command.trim()) reject('Command blocked.');
        const tail = stringList(value.args) ? ' ' + value.args.join(' ') : '';
        const line = normalizeCommand(command + tail);
        if (destructive.test(line) || blocked.some(part => line.includes(part))) reject('Command blocked.');
      }
      return [key, visit(item, depth + 1)];
    }));
  }

  return { allow, deny, limit, visit };
}

export class PolicyEngine {
  #roles = new Map();
  #clock;

  constructor(roles, { baseDir = process.cwd(), now = () => performance.now() } = {}) {
    check(isObject(roles) && Object.keys(roles).length, 'Expected at least one role.');
    this.#clock = now;
    for (const [name, role] of Object.entries(structuredClone(roles))) {
      check(isName(name), 'Invalid role name.');
      this.#roles.set(name, { ...compile(role, baseDir), hits: [], start: 0 });
    }
  }

  hasRole(role) { return this.#roles.has(role); }

  // Skip namespaces that cannot match. A wildcard before the first dot may
  // itself span dots, so retain ambiguous candidates for per-tool checks.
  mayDiscover(role, server) {
    const spec = this.#roles.get(role);
    if (!spec || !isName(server)) return false;
    const prefix = server + '.';
    if (spec.deny.some(rule => rule.endsWith('*') && matches(rule, prefix))) return false;
    return spec.allow.some(rule => {
      for (let i = 0; i < prefix.length; i++) {
        if (rule[i] === '*') return true;
        if (rule[i] !== '?' && rule[i] !== prefix[i]) return false;
      }
      return rule.length > prefix.length;
    });
  }

  allows(role, tool) {
    const spec = this.#roles.get(role);
    return !!spec && typeof tool === 'string' && tool.length <= 193 && isName(tool.split('.')[0]) &&
      tool.includes('.') && isTool(tool.slice(tool.indexOf('.') + 1)) &&
      spec.allow.some(rule => matches(rule, tool)) && !spec.deny.some(rule => matches(rule, tool));
  }

  authorize(role, tool, args) {
    if (!this.allows(role, tool)) reject('Tool unavailable or denied.');
    if (!isObject(args)) reject('Expected argument object.');
    const spec = this.#roles.get(role);
    const checked = spec.visit(args);
    const { hits, limit } = spec;
    const now = this.#clock();
    while (spec.start < hits.length && hits[spec.start] <= now - limit.windowMs) spec.start++;
    if (hits.length - spec.start >= limit.max) reject('Rate limit exceeded.');
    if (spec.start >= limit.max) {
      hits.splice(0, spec.start);
      spec.start = 0;
    }
    hits.push(now);
    return checked;
  }
}
