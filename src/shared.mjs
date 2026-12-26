export const version = '1.0.0';
export const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isName = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
export const isTool = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(value);
export const isId = value => typeof value === 'string' || Number.isSafeInteger(value);
export const textResult = text => ({ content: [{ type: 'text', text }] });

export class ConfigError extends Error {}
export class ToolError extends Error {}

export function check(ok, message) {
  if (!ok) throw new ConfigError(message);
}

export function fields(value, keys, label) {
  check(isObject(value) && Object.keys(value).every(key => keys.includes(key)),
    'Expected ' + label + ' with fields: ' + keys.join(', '));
}

export function stringList(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0);
}
