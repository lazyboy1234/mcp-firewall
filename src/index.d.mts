import type { Readable, Writable } from 'node:stream';

export type JsonObject = Record<string, unknown>;
type Awaitable<T> = T | Promise<T>;

export interface Tool {
  name: string;
  description?: string;
  inputSchema: JsonObject & { type: 'object' };
}

export interface ToolResult extends JsonObject {
  content: Array<{ type: string; [key: string]: unknown }>;
  structuredContent?: JsonObject;
  isError?: boolean;
}

export interface Upstream {
  listTools(): Awaitable<Tool[]>;
  callTool(name: string, args: JsonObject): Awaitable<ToolResult>;
  onChange?(callback: () => void): void;
  close?(): Awaitable<void>;
}

export interface Role {
  allow: string[];
  deny?: string[];
  pathJail?: string;
  pathKeys?: string[];
  commandKeys?: string[];
  blockCommands?: string[];
  rateLimit?: { max: number; windowMs: number };
}

export interface SearchResults { tools: Tool[]; unavailable?: number }
export function metaTools(): Tool[];

export class ToolRegistry {
  register(name: string, upstream: Upstream): this;
  search(query: string, options?: {
    limit?: number;
    allowed?: (name: string) => boolean;
    discover?: (server: string) => boolean;
  }): Promise<SearchResults>;
  invoke(name: string, args: JsonObject): Promise<ToolResult>;
  close(): Promise<void>;
}

export class PolicyEngine {
  constructor(roles: Record<string, Role>, options?: { baseDir?: string; now?: () => number });
  hasRole(role: string): boolean;
  mayDiscover(role: string, server: string): boolean;
  allows(role: string, tool: string): boolean;
  authorize(role: string, tool: string, args: JsonObject): JsonObject;
}

export class SecretRedactor {
  constructor(home?: string);
  text(input: string): string;
  schema(value: unknown): unknown;
  redact(value: unknown): unknown;
}

export type Response = { jsonrpc: '2.0'; id: string | number | null } & (
  { result: JsonObject } | { error: { code: number; message: string } }
);

export class FirewallServer {
  constructor(options: { registry: ToolRegistry; policy: PolicyEngine; role: string; redactor?: SecretRedactor });
  handle(message: unknown): Promise<Response | undefined>;
  search(query: string, limit?: number): Promise<SearchResults>;
  serve(input?: Readable, output?: Writable): Promise<void>;
  close(): Promise<void>;
}

export class ConfigError extends Error {}
export class ToolError extends Error {}
export function loadServer(options?: { config?: string; role?: string }): FirewallServer;
export function parseConfig(source: string): unknown;
