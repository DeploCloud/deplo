import {
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  type GraphQLSchema,
} from "graphql";

// Releases before 1.0 wrote Experimental: for the same thing.
const BETA = /^(Beta|Experimental):/;

// A break on something the stable release already called Beta: is not a break.
// https://deplo.build/docs/api-reference/stability
export function isBetaBreak(
  stable: GraphQLSchema,
  description: string,
): boolean {
  const value = /^(\w+) was removed from enum type (\w+)\./.exec(description);
  const at = value
    ? [value[0], value[2], value[1]]
    : /\b([A-Z]\w*)\.(\w+)/.exec(description);
  if (!at) return false;
  const type = stable.getType(at[1]);
  if (!type) return false;
  if (isEnumType(type))
    return BETA.test(type.getValue(at[2])?.description ?? "");
  if (isObjectType(type) || isInterfaceType(type) || isInputObjectType(type))
    return BETA.test(type.getFields()[at[2]]?.description ?? "");
  return false;
}
