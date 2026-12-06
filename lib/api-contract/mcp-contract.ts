import * as z from "zod";
import type { McpToolDef } from "../mcp/tools/tool-def";

type Input = { required: boolean; type?: unknown; enum?: unknown[] };
export type McpContract = Record<string, Record<string, Input>>;

// ponytail: compares presence, requiredness, type and enum values only; a tightened min/max goes unseen.
export function mcpContract(tools: McpToolDef[]): McpContract {
  const out: McpContract = {};
  for (const t of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
    const schema = z.toJSONSchema(t.input, {
      io: "input",
      unrepresentable: "any",
    }) as {
      properties?: Record<string, { type?: unknown; enum?: unknown[] }>;
      required?: string[];
    };
    const inputs: Record<string, Input> = {};
    for (const [field, p] of Object.entries(schema.properties ?? {}).sort()) {
      inputs[field] = {
        required: schema.required?.includes(field) ?? false,
        ...(p.type !== undefined && { type: p.type }),
        ...(p.enum && { enum: p.enum }),
      };
    }
    out[t.name] = inputs;
  }
  return out;
}

export function mcpBreaks(before: McpContract, after: McpContract): string[] {
  const out: string[] = [];
  for (const [tool, inputs] of Object.entries(before)) {
    const now = after[tool];
    if (!now) {
      out.push(`MCP tool ${tool} was removed.`);
      continue;
    }
    for (const [field, was] of Object.entries(inputs)) {
      const is = now[field];
      const at = `MCP tool ${tool} input ${field}`;
      if (!is) out.push(`${at} was removed.`);
      else {
        if (is.required && !was.required) out.push(`${at} became required.`);
        if (JSON.stringify(is.type) !== JSON.stringify(was.type))
          out.push(`${at} changed type.`);
        if (is.enum && !was.enum)
          out.push(`${at} now accepts only listed values.`);
        for (const v of was.enum ?? [])
          if (is.enum && !is.enum.includes(v))
            out.push(`${at} no longer accepts ${JSON.stringify(v)}.`);
      }
    }
    for (const [field, is] of Object.entries(now))
      if (is.required && !inputs[field])
        out.push(`MCP tool ${tool} input ${field} was added as required.`);
  }
  return out;
}
