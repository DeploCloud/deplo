type Tree = { [key: string]: string | Tree };

/** `messages` with each branded string written for `name`; branches it does not touch are shared. */
export function withBrandName<T extends object>(
  messages: T,
  branded: Record<string, string>,
  name: string,
): T {
  const root = { ...(messages as Tree) };
  const fresh = new Set<Tree>([root]);
  for (const [path, raw] of Object.entries(branded)) {
    const keys = path.split(".");
    const last = keys.pop()!;
    let node: Tree | null = root;
    for (const k of keys) {
      const child: string | Tree | undefined = node[k];
      if (!child || typeof child === "string") {
        node = null;
        break;
      }
      if (!fresh.has(child)) {
        node[k] = { ...child };
        fresh.add(node[k] as Tree);
      }
      node = node[k] as Tree;
    }
    if (node && typeof node[last] === "string")
      node[last] = raw.replaceAll("{brand}", name);
  }
  return root as T;
}
