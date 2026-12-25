export type Tree = { [key: string]: string | Tree };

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
        ? (typeof mine === "string" ? mine : value).replaceAll("{brand}", brand)
        : withBrand(value, brand, typeof mine === "object" ? mine : value);
  }
  return out;
}
