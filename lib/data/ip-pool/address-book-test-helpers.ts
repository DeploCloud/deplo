type Egress = { network: string; ipv4: string; ipv6: string };

/** The addresses of one server, refusing what the real server agent refuses. */
export function fakeAddressBook() {
  const bound = new Set<string>();
  const leaves = new Map<string, Egress>();
  /** Networks with nobody but the proxy on them, or gone from Docker. */
  const empty = new Set<string>();
  return {
    bound,
    empty,
    reset() {
      bound.clear();
      leaves.clear();
      empty.clear();
    },
    bindAddress: async ({ address }: { address: string }) => {
      bound.add(address);
      return { interface: "eth0", managed: true };
    },
    unbindAddress: async ({ address }: { address: string }) => {
      const on = [...leaves.values()].filter(
        (e) => e.ipv4 === address || e.ipv6 === address,
      );
      const used = on.find((e) => !empty.has(e.network));
      if (used)
        throw new Error(
          `network ${used.network} leaves from ${address}: set its egress first`,
        );
      for (const e of on) leaves.delete(e.network);
      return { removed: bound.delete(address) };
    },
    addressUsers: async ({ address }: { address: string }) => ({
      containers: [] as { name: string; owner: string }[],
      deploys: [] as { name: string; owner: string }[],
      networks: [...leaves.values()]
        .filter((e) => e.ipv4 === address || e.ipv6 === address)
        .map((e) => e.network),
    }),
    setNetworkEgress: async (e: Egress) => {
      for (const a of [e.ipv4, e.ipv6])
        if (a && !bound.has(a))
          throw new Error(`${a} is not on this server: bind it first`);
      if (e.ipv4 || e.ipv6) leaves.set(e.network, e);
      else leaves.delete(e.network);
      return { recreated: false, reconnected: [], failed: [] };
    },
  };
}
