/**
 * Validate values against the CIP-0103 OpenRPC definition.
 *
 * The schemas are read from the vendored `openrpc/openrpc-dapp-api.json`
 * (see openrpc/README.md for its source and commit). This is a small
 * validator for the JSON Schema subset that file uses, so the published
 * runner needs no schema library: `type`, `enum`, `properties`, `required`,
 * `additionalProperties`, `items`, `oneOf` and local `$ref`.
 */
import spec from './openrpc/openrpc-dapp-api.json';

type Schema = Record<string, unknown>;

const PREFIX = 'api-specs/openrpc-dapp-api.json#/components/schemas/';
const schemas = (spec as { components: { schemas: Record<string, Schema> } }).components.schemas;

/** The version of the vendored dApp API definition. */
export const OPENRPC_DAPP_API_VERSION: string = (spec as { info: { version: string } }).info.version;

function resolve(schema: Schema): Schema {
  let current = schema;
  for (let depth = 0; typeof current.$ref === 'string' && depth < 16; depth += 1) {
    const ref = current.$ref as string;
    const name = ref.startsWith(PREFIX) ? ref.slice(PREFIX.length) : ref.replace(/^#\/components\/schemas\//, '');
    const target = schemas[name];
    if (!target) throw new Error(`Unknown schema reference ${ref}`);
    current = target;
  }
  return current;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function check(value: unknown, raw: Schema, path: string, errors: string[]): void {
  const schema = resolve(raw);
  if (Array.isArray(schema.oneOf)) {
    const matches = (schema.oneOf as Schema[]).filter((option) => {
      const inner: string[] = [];
      check(value, option, path, inner);
      return inner.length === 0;
    });
    if (matches.length !== 1) errors.push(`${path}: matches ${matches.length} of the ${(schema.oneOf as Schema[]).length} allowed shapes, expected exactly 1`);
    return;
  }
  if (typeof schema.type === 'string') {
    const actual = typeOf(value);
    const ok = actual === schema.type || (schema.type === 'number' && actual === 'integer');
    if (!ok) {
      errors.push(`${path}: expected ${schema.type}, got ${actual}`);
      return;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }
  if (typeOf(value) === 'object') {
    const object = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) {
      if (object[key] === undefined) errors.push(`${path}.${key}: required`);
    }
    for (const [key, item] of Object.entries(object)) {
      if (item === undefined) continue;
      if (properties[key]) check(item, properties[key], `${path}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}.${key}: not allowed`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        check(item, schema.additionalProperties as Schema, `${path}.${key}`, errors);
      }
    }
  }
  if (typeOf(value) === 'array' && schema.items && typeof schema.items === 'object') {
    (value as unknown[]).forEach((item, index) => check(item, schema.items as Schema, `${path}[${index}]`, errors));
  }
}

/**
 * The schema of a method's result or event payload in the dApp API: a method
 * name (`connect`, `status`, `accountsChanged`, ...) or a component name
 * (`StatusEvent`, `TxChangedEvent`, ...).
 */
export function openRpcSchema(name: string): Schema | undefined {
  const method = (spec as { methods: Array<{ name: string; result: { schema: Schema } }> }).methods.find((m) => m.name === name);
  if (method) return method.result.schema;
  return schemas[name];
}

/** Errors validating `value` against the result or event schema `name`; empty when valid. */
export function validateOpenRpc(name: string, value: unknown): string[] {
  const schema = openRpcSchema(name);
  if (!schema) return [`No schema named ${name} in openrpc-dapp-api.json ${OPENRPC_DAPP_API_VERSION}`];
  const errors: string[] = [];
  check(value, schema, name, errors);
  return errors;
}
