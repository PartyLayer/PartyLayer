/**
 * ajv validators built from the vendored CIP-0103 OpenRPC definitions
 * (packages/conformance-runner/src/openrpc, see its README for source and commit).
 */
import Ajv, { type ValidateFunction } from 'ajv';
import api from '../../../packages/conformance-runner/src/openrpc/openrpc-dapp-api.json';

type Schema = Record<string, unknown>;
const PREFIX = 'api-specs/openrpc-dapp-api.json#/components/schemas/';

/** Rewrite the file-relative `$ref`s to the local `#/definitions/...` form ajv resolves. */
function localRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(localRefs);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = key === '$ref' && typeof item === 'string' ? item.replace(PREFIX, '#/definitions/') : localRefs(item);
  }
  return out;
}

const definitions = localRefs((api as { components: { schemas: Schema } }).components.schemas) as Record<string, Schema>;
const methods = (api as { methods: Array<{ name: string; params: Array<{ schema: Schema }>; result: { schema: Schema } }> }).methods;
const ajv = new Ajv({ allErrors: true, strict: false });
// The definition uses `format: uri`; formats are not asserted.
ajv.addFormat('uri', true);

const cache = new Map<string, ValidateFunction>();
function compile(key: string, schema: Schema): ValidateFunction {
  let validate = cache.get(key);
  if (!validate) {
    validate = ajv.compile({ ...(localRefs(schema) as Schema), definitions });
    cache.set(key, validate);
  }
  return validate;
}

/** Event name → its payload schema. statusChanged and connected carry a StatusEvent. */
const EVENT_SCHEMA: Record<string, Schema> = {
  statusChanged: { $ref: `${PREFIX}StatusEvent` },
  connected: { $ref: `${PREFIX}StatusEvent` },
};

export const OPENRPC_VERSION = (api as { info: { version: string } }).info.version;

/** ajv errors for a method result (`connect`, `status`, ...) or event payload; empty when valid. */
export function resultErrors(name: string, value: unknown): string[] {
  const schema = EVENT_SCHEMA[name] ?? methods.find((m) => m.name === name)?.result.schema;
  if (!schema) throw new Error(`No OpenRPC result or event named ${name}`);
  const validate = compile(`result:${name}`, schema);
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${name}${e.instancePath} ${e.message}`);
}

/** ajv errors for a method's params, or undefined when the method takes none. */
export function paramErrors(method: string, params: unknown): string[] | undefined {
  const entry = methods.find((m) => m.name === method);
  if (!entry) return [`Method not found: ${method}`];
  const schema = entry.params[0]?.schema;
  if (!schema) return undefined;
  const validate = compile(`params:${method}`, schema);
  return validate(params) ? [] : (validate.errors ?? []).map((e) => `params${e.instancePath} ${e.message}`);
}
