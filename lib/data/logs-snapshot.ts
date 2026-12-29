import "server-only";

import { StringDecoder } from "node:string_decoder";
import { LINK_OFFLINE_MESSAGE } from "../agent-reachability";
import { connectAgent } from "../infra/agent-client/connect";
import { logsStreamName, openLogs } from "../logs/follow";
import { resolveLogsTarget } from "./console";
import { resolveDatabaseLogsTarget } from "./databases/console";

const MAX_LINES = 500;
const MAX_BYTES = 64 * 1024;
const QUIET_MS = 400;
// A far server needs a few round trips before its first line.
const FIRST_LINE_MS = 3_000;
const HARD_MS = 5_000;

export interface LogsSnapshot {
  container: string;
  text: string;
  truncated: boolean;
}

function drain(
  handle: {
    onData(cb: (chunk: Buffer) => void): () => void;
    onExit(cb: (error?: string) => void): void;
    close(): void;
  },
  cleanup: () => void,
): Promise<{ text: string; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder("utf8");
    let out = "";
    let truncated = false;
    let done = false;
    let quiet: NodeJS.Timeout | undefined;

    const finish = (error?: string) => {
      if (done) return;
      done = true;
      clearTimeout(quiet);
      clearTimeout(hard);
      try {
        handle.close();
      } catch {}
      cleanup();
      if (error && !out) reject(new Error(streamFailure(error)));
      else resolve({ text: out, truncated });
    };

    const hard = setTimeout(finish, HARD_MS);
    const wait = (ms: number) => {
      clearTimeout(quiet);
      quiet = setTimeout(finish, ms);
    };

    handle.onData((chunk) => {
      if (done) return;
      out += decoder.write(chunk);
      if (out.length >= MAX_BYTES) {
        out = out.slice(-MAX_BYTES);
        truncated = true;
      }
      wait(QUIET_MS);
    });
    wait(FIRST_LINE_MS);
    handle.onExit(finish);
  });
}

export async function appLogsSnapshot(
  appId: string,
  opts: { container?: string; lines?: number } = {},
): Promise<LogsSnapshot> {
  const resolved = await resolveLogsTarget(appId, opts.container);
  if (!resolved.ok) throw new Error(logsFailure(resolved.reason));

  if (!resolved.server)
    throw new Error("This app has no server assigned yet, so it has no logs.");

  const tail = clampLines(opts.lines);
  const { handle, close } = await openLogs(
    appId,
    { ...resolved, server: resolved.server },
    tail,
  );
  const { text, truncated } = await drain(handle, close);
  return { container: logsStreamName(resolved.group), text, truncated };
}

export async function databaseLogsSnapshot(
  databaseId: string,
  opts: { container?: string; lines?: number } = {},
): Promise<LogsSnapshot> {
  const resolved = await resolveDatabaseLogsTarget(databaseId, opts.container);
  if (!resolved.ok) throw new Error(logsFailure(resolved.reason));

  const tail = clampLines(opts.lines);
  const conn = await connectAgent(resolved.serverId);
  const handle = conn.followLogs(databaseId, resolved.instance.name, tail);
  const { text, truncated } = await drain(handle, () => conn.close());
  return { container: resolved.instance.name, text, truncated };
}

function clampLines(lines: number | undefined): number {
  if (!Number.isFinite(lines)) return 200;
  return Math.min(Math.max(Math.trunc(lines as number), 1), MAX_LINES);
}

function streamFailure(reason: string): string {
  if (reason === "unreachable") return logsFailure(reason);
  return reason === "not-found"
    ? "The container is gone, so its logs can't be read."
    : `The server could not read the logs (${reason}).`;
}

function logsFailure(reason: string): string {
  switch (reason) {
    case "not-found":
      return "No such app in this team.";
    case "forbidden":
      return "This token can't read logs (it needs the view_logs capability).";
    case "unreachable":
      return `The server running this app is offline, so its logs can't be read right now. ${LINK_OFFLINE_MESSAGE}`;
    case "no-instance":
      return "This app has no container yet - deploy it first.";
    default:
      return `Logs are unavailable (${reason}).`;
  }
}
