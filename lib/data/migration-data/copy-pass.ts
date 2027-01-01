import "server-only";

import { blocker, type Note } from "../../migration/note";
import { formatBytes } from "../../utils";
import type { AgentConnection } from "../../infra/agent-client/connection";
import type { SourceCredential } from "../../migration/source";
import type {
  PairedHostMount,
  VolumePair,
} from "../../migration/map/volume-pairing";

import { appendRunItem } from "../migration-import/run-report";
import {
  copyHostPathBetween,
  copyVolumeBetween,
  isCopyAborted,
  type OnBytes,
  type VolumeCopyResult,
} from "../volume-migration";

import { missingVolumeMessage, sharedPathNote } from "./copy-notes";
import { copiedInRun, pathsOverlap, runTwinFor } from "./host-path-clashes";
import type { Landed } from "./landed-targets";
import type { DataSource } from "./source-data-host";
import type { SourceService } from "./source-services";
import { lines, reason, reportText } from "../../migration/report-text";
import { withPanel } from "../../migration/map/source-platform";

export interface CopyTally {
  moved: number;
  failed: number;
  empty: number;
  missing: number;
  notCopied: number;
  sourceGone: boolean;
  lost: string[];
}

export function newCopyTally(): CopyTally {
  return {
    moved: 0,
    failed: 0,
    empty: 0,
    missing: 0,
    notCopied: 0,
    sourceGone: false,
    lost: [],
  };
}

export interface CopyContext {
  credential: SourceCredential;
  runId: string;
  panel: string;
  path: string;
  svc: SourceService;
  landed: Landed;
  running: boolean;
  // Read while the source keeps serving (a copy without stopping it).
  live?: boolean;
  sourceServerId: string;
  source: DataSource;
  dest: AgentConnection;
  signal: AbortSignal;
  onBytes?: OnBytes;
  notes: Note[];
  tally: CopyTally;
}

type Outcome = "created" | "skipped" | "failed" | "manual" | "unsupported";

async function record(
  ctx: CopyContext,
  sourceName: string,
  outcome: Outcome,
  message: string,
  blocking = false,
): Promise<void> {
  await appendRunItem(ctx.runId, ctx.panel, {
    path: ctx.path,
    sourceKind: "volume",
    sourceName,
    outcome,
    targetKind: ctx.landed.targetKind,
    targetId: ctx.landed.targetId,
    message,
    blocking,
  });
}

async function recordEmpty(
  ctx: CopyContext,
  sourceName: string,
  mountPath: string,
  copied: VolumeCopyResult,
  leftAsIs: string,
): Promise<void> {
  ctx.tally.empty++;
  if (copied.missing) ctx.tally.missing++;
  if (copied.missing && ctx.running) {
    ctx.tally.notCopied++;
    ctx.tally.lost.push(
      reportText("copy.notThere", {
        source: sourceName,
        path: mountPath,
        panel: ctx.panel,
        service: ctx.svc.name,
      }),
    );
  }
  await record(
    ctx,
    sourceName,
    copied.missing && ctx.running ? "failed" : "skipped",
    copied.missing
      ? missingVolumeMessage(sourceName, ctx.svc.name, ctx.running)
      : leftAsIs,
  );
}

async function recordCopied(
  ctx: CopyContext,
  sourceName: string,
  message: string,
): Promise<void> {
  ctx.tally.moved++;
  await record(
    ctx,
    sourceName,
    "created",
    lines(
      message,
      ctx.live &&
        ctx.running &&
        reportText("copy.live", { service: ctx.svc.name }),
    ),
  );
}

async function recordFailure(
  ctx: CopyContext,
  sourceName: string,
  mountPath: string,
  e: unknown,
): Promise<void> {
  if (isCopyAborted(e)) throw e;
  ctx.tally.failed++;
  if (isHostGone(e)) ctx.tally.sourceGone = true;
  const message = reportText("copy.failed", {
    source: sourceName,
    path: mountPath,
    error: reason(e),
  });
  ctx.notes.push(message);
  ctx.tally.lost.push(withPanel(message, ctx.panel));
  await record(ctx, sourceName, "failed", message);
}

function isHostGone(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 14) return true;
  return e instanceof Error && /\b14 UNAVAILABLE\b/.test(e.message);
}

export async function copyPairedVolumes(
  ctx: CopyContext,
  pairs: VolumePair[],
): Promise<void> {
  for (const pair of pairs) {
    try {
      const copied = await copyVolumeBetween(
        ctx.source,
        ctx.dest,
        pair.sourceVolume,
        pair.targetVolume,
        ctx.onBytes,
        ctx.signal,
      );
      if (copied.empty) {
        await recordEmpty(
          ctx,
          pair.sourceVolume,
          pair.mountPath,
          copied,
          reportText("copy.empty", {
            source: pair.sourceVolume,
            target: pair.targetVolume,
            path: pair.mountPath,
          }),
        );
        continue;
      }
      await recordCopied(
        ctx,
        pair.sourceVolume,
        lines(
          reportText("copy.done", {
            size: formatBytes(copied.bytes),
            target: pair.targetVolume,
            path: pair.mountPath,
          }),
          pair.note,
          copied.dropped,
        ),
      );
    } catch (e) {
      await recordFailure(ctx, pair.sourceVolume, pair.mountPath, e);
    }
  }
}

export async function copyBindMounts(
  ctx: CopyContext,
  binds: PairedHostMount[],
  bindOwners: { appId: string; name: string; path: string }[],
  mayCopyHostPaths: boolean,
): Promise<void> {
  for (const bind of binds) {
    // The source path is the panel's word even when it lands under the stack.
    if (!mayCopyHostPaths) {
      const message = reportText("path.needsAdmin", {
        path: bind.sourcePath,
        mountPath: bind.mountPath,
      });
      ctx.tally.notCopied++;
      ctx.tally.lost.push(message);
      await record(ctx, bind.sourcePath, "manual", message);
      continue;
    }
    if (
      ctx.sourceServerId === ctx.landed.targetServerId &&
      bind.sourcePath === bind.targetPath
    ) {
      await record(
        ctx,
        bind.sourcePath,
        "skipped",
        reportText("path.samePlace", { path: bind.sourcePath }),
      );
      continue;
    }
    const clash = bindOwners.find((o) => pathsOverlap(o.path, bind.targetPath));
    if (
      clash &&
      (await runTwinFor(ctx.credential, ctx.runId, ctx.svc, clash.appId))
    ) {
      if (await copiedInRun(ctx.runId, bind.targetPath)) {
        await record(
          ctx,
          bind.sourcePath,
          "skipped",
          reportText("path.sharedCopied", {
            path: bind.targetPath,
            app: clash.name,
          }),
        );
        continue;
      }
    } else if (clash) {
      ctx.tally.notCopied++;
      const message = sharedPathNote(clash, bind.targetPath);
      ctx.notes.push(blocker(message));
      ctx.tally.lost.push(message);
      await record(ctx, bind.sourcePath, "manual", message, true);
      continue;
    }
    try {
      const copied = await copyHostPathBetween(
        ctx.source,
        ctx.dest,
        bind.sourcePath,
        bind.targetPath,
        ctx.onBytes,
        ctx.signal,
      );
      if (copied.empty) {
        await recordEmpty(
          ctx,
          bind.sourcePath,
          bind.mountPath,
          copied,
          reportText("copy.empty", {
            source: bind.sourcePath,
            target: bind.targetPath,
            path: bind.mountPath,
          }),
        );
        continue;
      }
      await recordCopied(
        ctx,
        bind.sourcePath,
        lines(
          reportText("copy.donePath", {
            size: formatBytes(copied.bytes),
            target: bind.targetPath,
            path: bind.mountPath,
            kind: copied.file ? "file" : "folder",
          }),
          copied.dropped,
        ),
      );
    } catch (e) {
      await recordFailure(ctx, bind.sourcePath, bind.mountPath, e);
    }
  }
}
