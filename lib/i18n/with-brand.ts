export type Tree = { [key: string]: string | Tree };

// Inside a plural's branch a bare # is the count.
function inPlural(message: string, at: number): boolean {
  const open: number[] = [];
  for (let i = 0; i < at; i++) {
    if (message[i] === "{") open.push(i);
    else if (message[i] === "}") open.pop();
  }
  return (
    open.length > 1 &&
    /^\{\s*\w+\s*,\s*(plural|selectordinal)\b/.test(message.slice(open.at(-2)))
  );
}

// A name is text, never message syntax: "Acme {dev}" would break every message that says it.
function fill(message: string, brand: string): string {
  if (!/[{}<>#']/.test(brand))
    return message.replaceAll("{brand}", () => brand);
  return message.replace(/'?\{brand\}'?/g, (found, at: number) => {
    const special = inPlural(message, at) ? "[{}<>#]" : "[{}<>]";
    return found
      .replace("{brand}", () => brand)
      .replaceAll("'", "''")
      .replace(new RegExp(`${special}(.*${special})?`, "s"), "'$&'");
  });
}

/** `base` with `{brand}` filled in; a string `over` has wins. */
export function withBrand(
  base: Tree,
  brand: string,
  over: Tree | undefined = base,
): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(base)) {
    const mine = over[key];
    out[key] =
      typeof value === "string"
        ? fill(typeof mine === "string" ? mine : value, brand)
        : withBrand(value, brand, typeof mine === "object" ? mine : value);
  }
  return out;
}
