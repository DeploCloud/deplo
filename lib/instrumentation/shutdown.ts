export async function releaseLeasesOnExit(): Promise<void> {
  const { holdExitUntil } = await import("./hold-exit");
  const { stopAcquiringLeases } = await import("@/lib/scheduler/lease");
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.once(sig, () => {
      // A recreated container has a new hostname, so a lease left behind blocks its successor for 2h.
      stopAcquiringLeases();
      const done = Promise.allSettled([
        import("@/lib/monitoring/supervisor").then(({ stopMetricsStreams }) =>
          stopMetricsStreams(),
        ),
        import("@/lib/backups/scheduler").then(
          ({ releaseBackupSchedulerLease }) => releaseBackupSchedulerLease(),
        ),
        import("@/lib/docker-cleanup/scheduler").then(
          ({ releaseDockerCleanupLease }) => releaseDockerCleanupLease(),
        ),
        import("@/lib/previews/reaper").then(({ releasePreviewReaperLease }) =>
          releasePreviewReaperLease(),
        ),
        import("@/lib/data/team-lifecycle/sweep").then(
          ({ releaseLifecycleLease }) => releaseLifecycleLease(),
        ),
        import("@/lib/crons/scheduler").then(({ releaseCronSchedulerLease }) =>
          releaseCronSchedulerLease(),
        ),
        import("@/lib/extensions/schedules").then(
          ({ stopExtensionScheduler }) => stopExtensionScheduler(),
        ),
        import("@/lib/security-updates/scheduler").then(
          ({ releaseSecurityUpdatesLease }) => releaseSecurityUpdatesLease(),
        ),
        import("@/lib/auto-updates/scheduler").then(
          ({ releaseAutoUpdateLease }) => releaseAutoUpdateLease(),
        ),
        import("@/lib/app-store/scheduler").then(({ releaseAppStoreLease }) =>
          releaseAppStoreLease(),
        ),
        import("@/lib/notify/maintenance").then(({ releaseMaintenanceLease }) =>
          releaseMaintenanceLease(),
        ),
        import("@/lib/data/migration-runner/run-loop").then(
          ({ releaseMigrationRunnerLease }) => releaseMigrationRunnerLease(),
        ),
        import("@/lib/graphql/pubsub").then(({ stopPubSubBridge }) =>
          stopPubSubBridge(),
        ),
        import("@/lib/infra/agent-link/listener").then(
          ({ stopAgentLinkListener }) => stopAgentLinkListener(),
        ),
      ]);
      holdExitUntil(done, 3000);
    });
  }
}
