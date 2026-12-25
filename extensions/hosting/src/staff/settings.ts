import type { HostingSettings } from "@deplocloud/sdk/manifest";
import { call } from "../shared/host";
import { type Settings, settings } from "../shared/store";
import { type Fn, ok, type Page, type StaffActionRow } from "../shared/types";

/** Ours, and the ones Deplo keeps. */
export type AllSettings = Settings & HostingSettings;

const read: Fn<Record<string, never>, AllSettings> = async () =>
  ok({
    ...(await settings()),
    ...(await call("hosting.settings.write", { op: "read" })),
  });

const save: Fn<
  Partial<
    Settings &
      Pick<
        HostingSettings,
        "graceDays" | "connectionLogDays" | "accessLogDays" | "cpuOvercommit"
      >
  >,
  null
> = async () => ok(null);

const staffActions: Fn<{ page: number }, Page<StaffActionRow>> = async ({
  page,
}) => ok({ rows: [], page, more: false });

export const functions = {
  "settings.read": read,
  "settings.save": save,
  "settings.staff_actions": staffActions,
};
