import { homedir } from 'node:os';

const secretField = /(?:^|[._-])(?:(?:x|openai|github|aws|anthropic)[_-]?)?(?:api[_-]?key|(?:access|refresh|auth|id|session|security|bearer)?[_-]?token|(?:secret[_-]?)?access[_-]?key(?:[_-]?id)?|secret(?:[_-]?key)?|client[_-]?secret|password|passwd|authorization|cookie|private[_-]?key)$/i;
const assignment = /(\b(?:[\w-]{1,64}[_-])?(?:api[_-]?key|(?:access|refresh|auth|id|session|security)?[_-]?token|secret(?:[_-]?access)?[_-]?key|secret|password|passwd|authorization)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&"'}]+)/gi;
const credentials = /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}\b|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|sk-(?:proj-|svcacct-|ant-)?[\w-]{12,}|AIza[\w-]{25,}|(?:sk|rk)_(?:live|test)_[\w-]{10,})/g;
const mask = '[REDACTED]';

export class SecretRedactor {
  constructor(home = homedir()) {
    this.home = home.length > 1 ? home : '';
  }

  text(input) {
    const value = this.home ? input.replaceAll(this.home, '~') : input;
    return value
      .replace(/(?:\/(?:Users|home)\/|[A-Z]:[\\/]+Users[\\/]+)[^\\/\s"'<>,:;]+/gi, '~')
      .replace(/\b(Bearer|Basic)[ \t]+[^\s,;"'<>}\]]+/gi, '$1 ' + mask)
      .replace(credentials, mask)
      .replace(assignment, (_, prefix) => prefix + mask);
  }

  // A schema's "token" property describes a field; it isn't the field value.
  schema(value, depth = 0, sensitive = false) {
    if (depth > 80) return mask;
    if (Array.isArray(value)) return value.map(item => this.schema(item, depth + 1, sensitive));
    if (!value || typeof value !== 'object') return typeof value === 'string' ? this.text(value) : value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (key === 'properties' && item && typeof item === 'object') {
        return [key, Object.fromEntries(Object.entries(item).map(([name, field]) =>
          [this.text(name), this.schema(field, depth + 1, secretField.test(name))]))];
      }
      if (sensitive && ['default', 'example', 'examples', 'const', 'enum'].includes(key)) {
        return [key, Array.isArray(item) ? [mask] : mask];
      }
      return [this.text(key), secretField.test(key) ? mask : this.schema(item, depth + 1, sensitive)];
    }));
  }

  // Rebuild rather than mutate. Object.fromEntries keeps "__proto__" an own key.
  redact(value, depth = 0) {
    if (depth > 80) return mask;
    if (typeof value === 'string') {
      if (/^\s*[\[{]/.test(value)) {
        let json;
        try { json = JSON.parse(value); } catch { /* ordinary text */ }
        if (json) return JSON.stringify(this.redact(json, depth + 1));
      }
      return this.text(value);
    }
    if (Array.isArray(value)) return value.map(item => this.redact(item, depth + 1));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        this.text(key), secretField.test(key) ? mask : this.redact(item, depth + 1),
      ]));
    }
    return value;
  }
}
