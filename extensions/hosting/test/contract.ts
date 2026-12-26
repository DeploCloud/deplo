import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

// test/contract/ is a copy of the API's contract, which is written in the hosting notes.
const read = (file: string) =>
  parse(readFileSync(join(import.meta.dirname, "contract", file), "utf8"));

interface Schema {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  pattern?: string;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
  minProperties?: number;
  required?: string[];
  properties?: Record<string, Schema>;
  propertyNames?: Schema;
  additionalProperties?: Schema;
  items?: Schema;
  oneOf?: Schema[];
  allOf?: Schema[];
}

export const openapi = read("openapi.yaml");
export const schemas: Record<string, Schema> = read("schemas.yaml");

function resolve(schema: Schema): Schema {
  if (schema.$ref) {
    const target = schemas[schema.$ref.split("#/")[1]];
    if (!target) throw new Error(`no schema ${schema.$ref}`);
    return resolve(target);
  }
  if (!schema.allOf) return schema;
  const parts = schema.allOf.map(resolve);
  return {
    type: "object",
    required: parts.flatMap((p) => p.required ?? []),
    properties: Object.assign({}, ...parts.map((p) => p.properties)),
  };
}

const typeOf = (v: unknown) =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : Number.isInteger(v)
        ? "integer"
        : typeof v;
const FORMATS: Record<string, (v: string) => boolean> = {
  uri: URL.canParse,
  email: (v) => /^[^\s@]+@[^\s@]+$/.test(v),
  "date-time": (v) =>
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|\+00:00)$/.test(v) &&
    !Number.isNaN(Date.parse(v)),
};

/** What in `value` does not follow the schema; a field the schema does not name is one of them. */
export function problems(
  schema: string | Schema,
  value: unknown,
  at = "",
): string[] {
  const s = resolve(
    typeof schema === "string" ? { $ref: `#/${schema}` } : schema,
  );
  const bad = (why: string) => [`${at || "value"}: ${why}`];
  if (s.oneOf) {
    const each = s.oneOf.map((o) => problems(o, value, at));
    return each.some((e) => !e.length) ? [] : each.flat();
  }
  const type = typeOf(value);
  const allowed = s.type === undefined ? [type] : [s.type].flat();
  if (
    !allowed.includes(type) &&
    !(type === "integer" && allowed.includes("number"))
  )
    return bad(`is ${type}, not ${allowed.join(" or ")}`);
  if (s.enum && value !== null && !s.enum.includes(value))
    return bad(`${JSON.stringify(value)} is not one of ${s.enum.join(", ")}`);
  if (typeof value === "string") {
    if (s.pattern && !new RegExp(s.pattern).test(value))
      return bad(`"${value}" does not match ${s.pattern}`);
    if (s.format && FORMATS[s.format] && !FORMATS[s.format](value))
      return bad(`"${value}" is no ${s.format}`);
    if (value.length < (s.minLength ?? 0)) return bad("is too short");
    if (value.length > (s.maxLength ?? Infinity)) return bad("is too long");
  }
  if (typeof value === "number") {
    if (value < (s.minimum ?? -Infinity)) return bad("is too small");
    if (value > (s.maximum ?? Infinity)) return bad("is too big");
  }
  if (Array.isArray(value)) {
    if (value.length > (s.maxItems ?? Infinity)) return bad("has too many");
    return value.flatMap((v, i) =>
      s.items ? problems(s.items, v, `${at}[${i}]`) : [],
    );
  }
  if (type !== "object") return [];
  const entries = Object.entries(value as object);
  return [
    ...(entries.length < (s.minProperties ?? 0) ? bad("has too few") : []),
    ...(s.required ?? [])
      .filter((k) => !Object.hasOwn(value as object, k))
      .flatMap((k) => bad(`"${k}" is missing`)),
    ...entries.flatMap(([k, v]) => {
      const here = at ? `${at}.${k}` : k;
      const known = s.properties?.[k] ?? s.additionalProperties;
      if (s.propertyNames && problems(s.propertyNames, k).length)
        return [`${here}: is not a name it can have`];
      if (known) return problems(known, v, here);
      return s.properties ? [`${here}: is not in the contract`] : [];
    }),
  ];
}
