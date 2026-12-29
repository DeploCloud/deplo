// A Deplo update rewrites this host's proxy stack; apps' Cloudflare Tunnel connectors come back here.
export function startTunnelChecks(): void {
  const g = globalThis as { __deploTunnelRestore?: boolean };
  if (g.__deploTunnelRestore) return;
  g.__deploTunnelRestore = true;
  const run = async () => {
    const { instanceFrozen } = await import("@/lib/data/deplo-move/freeze");
    if (await instanceFrozen()) return;
    const { restoreTunnelConnectors } =
      await import("@/lib/data/dns-providers/tunnels");
    const n = await restoreTunnelConnectors();
    if (n > 0)
      console.log(`[deplo] restored ${n} Cloudflare Tunnel connector(s)`);
    // A hostname follows its App to the server it runs on, and every tunnel routes as Deplo derives it.
    const { reconcileTunnelDomains } =
      await import("@/lib/data/dns-providers/follow");
    await reconcileTunnelDomains();
  };
  const tick = () =>
    void run().catch((e) =>
      console.error("[deplo] tunnel connector check failed:", e),
    );
  setInterval(tick, 10 * 60 * 1000).unref?.();
  setTimeout(tick, 60_000).unref?.();
}

export async function startMaintenanceSweeps(): Promise<void> {
  const g = globalThis as { __deploCertSweep?: boolean };
  if (g.__deploCertSweep) return;
  g.__deploCertSweep = true;
  try {
    const { sweepExpiringAgentCerts } =
      await import("@/lib/agent/cert-renewal");
    const { runMaintenanceSweep } = await import("@/lib/notify/maintenance");
    const run = () => {
      void sweepExpiringAgentCerts().catch((e) =>
        console.error("[cert-renewal] sweep failed:", e),
      );
      void runMaintenanceSweep().catch((e) =>
        console.error("[deplo] maintenance sweep failed:", e),
      );
    };
    setInterval(run, 12 * 60 * 60 * 1000).unref?.();
    setTimeout(run, 60_000).unref?.();
  } catch (e) {
    console.error("[deplo] cert-renewal sweep startup failed:", e);
  }
}
