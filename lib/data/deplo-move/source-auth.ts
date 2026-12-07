import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { sha256Hex } from "../../crypto";
import { MOVE_CODE_PREFIX } from "../../deplo-move/protocol";
import {
  AgentUnreachableError,
  toAgentError,
} from "../../infra/agent-client/errors";
import { unreachableMessage } from "../../infra/server-health";
import { nowIso } from "../../ids";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { MoveRefusedError, type SourceMoveRow } from "./source-row";

export { MoveRefusedError };

// Who is calling: the move code plus the new Deplo's own name for itself (MOVE_PEER_HEADER / _URL_HEADER).
export interface MoveCaller {
  code: string;
  peerInstance: string;
  peerUrl: string;
}

function originOf(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

const INVALID_CODE =
  "This move code is not valid. Create a new one on the old Deplo.";
const FINISHED =
  "This copy already finished. Copying this Deplo again needs a new move code.";

// The ONLY gate of every step: never a session, never an API token (ADR-0035).
export async function authenticateMoveCode(
  raw: string,
  peerInstance: string,
  peerUrl: string,
): Promise<SourceMoveRow> {
  const code = raw.trim();
  if (!code.startsWith(MOVE_CODE_PREFIX))
    throw new MoveRefusedError(INVALID_CODE, 401);
  const db = getDb();
  let [row] = await db
    .select()
    .from(deploMoves)
    .where(
      and(
        eq(deploMoves.side, "source"),
        eq(deploMoves.codeHash, sha256Hex(code)),
      ),
    )
    .limit(1);
  if (!row) throw new MoveRefusedError(INVALID_CODE, 401);

  const peer = peerInstance.trim();
  if (!peer)
    throw new MoveRefusedError("The new Deplo did not say who it is.", 400);
  if (peer === instanceFingerprint())
    throw new MoveRefusedError(
      "This move code belongs to this Deplo. Use it on the new one.",
      403,
    );

  if (row.state === "armed") {
    if (!row.expiresAt || Date.parse(row.expiresAt) <= Date.now())
      throw new MoveRefusedError(
        "This move code expired. Create a new one on the old Deplo.",
        401,
      );
    const [bound] = await db
      .update(deploMoves)
      .set({
        state: "bound",
        peerInstance: peer,
        // Only shown to people; the instance is what the code is bound to.
        peerUrl: originOf(peerUrl),
        updatedAt: nowIso(),
      })
      .where(and(eq(deploMoves.id, row.id), eq(deploMoves.state, "armed")))
      .returning();
    if (bound) return bound;
    [row] = await db
      .select()
      .from(deploMoves)
      .where(eq(deploMoves.id, row.id))
      .limit(1);
    if (!row) throw new MoveRefusedError(INVALID_CODE, 401);
  }
  if (row.peerInstance !== peer)
    throw new MoveRefusedError(
      "This move code is already in use by another Deplo.",
      403,
    );
  return row;
}

export function auth(caller: MoveCaller): Promise<SourceMoveRow> {
  return authenticateMoveCode(caller.code, caller.peerInstance, caller.peerUrl);
}

export function requireLive(row: SourceMoveRow): void {
  if (row.state === "done") throw new MoveRefusedError(FINISHED, 409);
}

export function requireCopying(row: SourceMoveRow): void {
  requireLive(row);
  if (row.state !== "copying")
    throw new MoveRefusedError(
      "The copy has not started: the old Deplo has not sent its data yet.",
      409,
    );
}

// Never 502-504: the new Deplo reads those as this panel being down. 424 says a server agent did not answer.
export function toRefusal(e: unknown, who?: string): unknown {
  if (e instanceof MoveRefusedError) return e;
  const code = (e as { code?: unknown } | null)?.code;
  // A database or file-system error stays internal: the route masks it.
  if (typeof code === "string" || (e as Error)?.name === "DrizzleQueryError")
    return e;
  const err = toAgentError(e);
  const prefix = who ? `${who}: ` : "";
  if (err instanceof AgentUnreachableError)
    return new MoveRefusedError(
      prefix + (unreachableMessage(err) ?? err.message),
      424,
    );
  const agentCode = typeof code === "number" ? code : undefined;
  return new MoveRefusedError(
    prefix + err.message,
    agentCode === 5 ? 404 : 409,
    agentCode,
  );
}

// For the route: what a data stream that failed before its first byte answers.
export function dataRefusal(e: unknown): unknown {
  return toRefusal(e);
}
