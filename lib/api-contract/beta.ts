import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  type GraphQLNamedType,
  type GraphQLSchema,
} from "graphql";

// Releases before 1.0 wrote Experimental: for the same thing.
const isBeta = (x: { description?: string | null }) =>
  /^(Beta|Experimental):/.test(x.description ?? "");

// Every `Type` and `Type.field` a caller reaches without passing through something in Beta.
export function promisedNames(schema: GraphQLSchema): Set<string> {
  const names = new Set<string>();
  const visit = (type: GraphQLNamedType | null | undefined | void) => {
    if (!type || names.has(type.name) || isBeta(type)) return;
    names.add(type.name);
    if (isUnionType(type)) type.getTypes().forEach(visit);
    if (isEnumType(type))
      for (const v of type.getValues())
        if (!isBeta(v)) names.add(`${type.name}.${v.name}`);
    if (isObjectType(type) || isInterfaceType(type) || isInputObjectType(type))
      for (const field of Object.values(type.getFields())) {
        if (isBeta(field)) continue;
        names.add(`${type.name}.${field.name}`);
        visit(getNamedType(field.type));
        if ("args" in field)
          for (const arg of field.args)
            if (!isBeta(arg)) visit(getNamedType(arg.type));
      }
  };
  visit(schema.getQueryType());
  visit(schema.getMutationType());
  visit(schema.getSubscriptionType());
  return names;
}

// A break on what the stable release already called Beta:, or gave only through it, is not a break.
// https://deplo.build/docs/api-reference/stability
export function isBetaBreak(
  stable: GraphQLSchema,
  description: string,
): boolean {
  const name =
    /\b[A-Z]\w*\.\w+/.exec(description)?.[0] ??
    /^\w+(?= was removed\.$)/.exec(description)?.[0];
  if (!name || !stable.getType(name.split(".")[0])) return false;
  return !promisedNames(stable).has(name);
}
