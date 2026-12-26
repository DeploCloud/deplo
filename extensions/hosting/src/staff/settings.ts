import type { HostingSettings } from "@deplocloud/sdk/manifest";
import { call } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, readKv, type Settings, settings, writeKv } from "../shared/store";
import {
  type Fn,
  ok,
  type Page,
  PAGE_SIZE,
  refuse,
  type StaffActionRow,
} from "../shared/types";

/** Ours, and the ones Deplo keeps. */
export type AllSettings = Settings &
  HostingSettings & {
    /** The steps of "Start selling" that staff skipped. */
    skipped: string[];
  };
export type Editable = Settings &
  Pick<
    HostingSettings,
    "graceDays" | "connectionLogDays" | "accessLogDays" | "cpuOvercommit"
  >;

const OURS = ["maxWaitMinutes", "requestLogMonths", "staffLogMonths"] as const;
const DEPLOS = [
  "graceDays",
  "connectionLogDays",
  "accessLogDays",
  "cpuOvercommit",
] as const;
/** From, to. The page puts the same on its fields. */
export const RANGES: Record<keyof Editable, readonly [number, number]> = {
  maxWaitMinutes: [1, 60],
  requestLogMonths: [1, 60],
  staffLogMonths: [1, 60],
  graceDays: [0, 365],
  connectionLogDays: [1, 3650],
  accessLogDays: [1, 3650],
  cpuOvercommit: [1, 32],
};

const read: Fn<Record<string, never>, AllSettings> = async () =>
  ok({
    ...(await settings()),
    ...(await call("hosting.settings.write", { op: "read" })),
    skipped: (await readKv("selling.skipped")) ?? [],
  });

/** `notApplied`: the servers that take the new log days only at their next link. */
const save: Fn<Partial<Editable>, { notApplied: string[] }> = async (
  input,
  who,
) => {
  const given = [...OURS, ...DEPLOS].filter((n) => input[n] !== undefined);
  for (const name of given) {
    const value = input[name];
    const [from, to] = RANGES[name];
    const holds =
      typeof value === "number" &&
      value >= from &&
      value <= to &&
      (name === "cpuOvercommit" || Number.isInteger(value));
    if (!holds)
      return refuse(
        "invalid_value",
        "provider",
        `${name} goes from ${from} to ${to}.`,
        { field: name },
      );
  }
  const pick = (names: readonly (keyof Editable)[]) =>
    Object.fromEntries(
      names.filter((n) => given.includes(n)).map((n) => [n, input[n]]),
    );
  const [ours, deplos] = [pick(OURS), pick(DEPLOS)];
  // Deplo's first: it is the one that can refuse.
  const { notApplied } = Object.keys(deplos).length
    ? await call("hosting.settings.write", { op: "write", ...deplos })
    : { notApplied: [] };
  if (Object.keys(ours).length)
    await writeKv("settings", { ...(await settings()), ...ours });
  if (given.length)
    await logStaff(
      who,
      "settings.save",
      null,
      given.map((n) => `${n}: ${input[n]}`).join(", "),
    );
  return ok({ notApplied });
};

const staffActions: Fn<{ page: number }, Page<StaffActionRow>> = async ({
  page,
}) => {
  const rows = (await all("staff_actions", undefined, {
    orderBy: [
      { column: "at", direction: "desc" },
      { column: "id", direction: "desc" },
    ],
    limit: PAGE_SIZE + 1,
    offset: page * PAGE_SIZE,
  })) as StaffActionRow[];
  return ok({
    rows: rows.slice(0, PAGE_SIZE),
    page,
    more: rows.length > PAGE_SIZE,
  });
};

export const functions = {
  "settings.read": read,
  "settings.save": save,
  "settings.staff_actions": staffActions,
};
