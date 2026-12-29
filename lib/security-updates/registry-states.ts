import "server-only";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { workloadImages } from "../db/schema/control-plane/security-updates";
import { registryState } from "./registry-check";

const REGISTRY_EVERY_MS = 6 * 60 * 60_000;

// Ask each vendor image's registry for its current digest and a newer tag, at most every 6 hours.
export async function refreshRegistryStates(now: Date): Promise<void> {
  const before = new Date(now.getTime() - REGISTRY_EVERY_MS).toISOString();
  const db = getDb();
  const refs = await db
    .selectDistinct({ imageRef: workloadImages.imageRef })
    .from(workloadImages)
    .where(
      and(
        sql`${workloadImages.imageRef} not like 'deplo/%'`,
        or(
          isNull(workloadImages.registryCheckedAt),
          lt(workloadImages.registryCheckedAt, before),
        ),
      ),
    );
  const stamp = now.toISOString();
  for (const { imageRef } of refs) {
    const state = await registryState(imageRef).catch(() => ({
      status: "unknown" as const,
    }));
    const set =
      state.status === "ok"
        ? {
            registryStatus: "ok",
            registryDigest: state.digest,
            newerTag: state.newerTag,
            newerTagDigest: state.newerTagDigest,
          }
        : state.status === "private"
          ? {
              registryStatus: "private",
              registryDigest: null,
              newerTag: null,
              newerTagDigest: null,
            }
          : {};
    await db
      .update(workloadImages)
      .set({ ...set, registryCheckedAt: stamp })
      .where(eq(workloadImages.imageRef, imageRef));
  }
}
