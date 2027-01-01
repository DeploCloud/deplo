"use client";

import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { LogOut } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";
import type { Messages } from "@/lib/i18n/catalog";

import {
  ariaSort,
  SortableHead,
  SortButton,
  useTableSort,
} from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { EmptyState } from "@/components/shared/empty-state";
import { DeviceMark } from "@/components/shared/device-brand";
import { titleClass } from "@/components/shared/page-header";
import { gqlAction } from "@/lib/graphql-client";
import type { UserSessionDTO } from "@/lib/data/account/sessions";
import { NoDevicesArt } from "@/components/art/settings";
import { useFormats } from "@/lib/i18n/format";

type Words = ReturnType<typeof createTranslator<Messages, "security.devices">>;

export function deviceName(
  t: Words,
  { browser, os }: Pick<UserSessionDTO, "browser" | "os">,
): string {
  if (browser && os) return t("browserOn", { browser, os });
  return browser ?? os ?? t("unknownDevice");
}

const DEVICE_SORT = {
  device: (s: UserSessionDTO) => s.label,
  ip: (s: UserSessionDTO) => s.ipAddress,
  lastSeen: (s: UserSessionDTO) => Date.parse(s.lastSeenAt),
  signedIn: (s: UserSessionDTO) => Date.parse(s.createdAt),
};

export function DevicesPanel({ sessions }: { sessions: UserSessionDTO[] }) {
  const t = useTranslations("security.devices");
  const f = useFormats();
  const router = useRouter();
  const {
    visible: rows,
    remove,
    restore,
  } = useOptimisticRemove(sessions, (s) => s.id);
  const current = rows.find((s) => s.current);
  const others = rows.filter((s) => !s.current);
  const sorted = useTableSort(others, DEVICE_SORT);

  async function revoke(
    id: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    remove(id);
    const res = await gqlAction(
      `mutation ($id: ID!) { revokeSession(id: $id) }`,
      {
        id,
      },
    );
    if (!res.ok) {
      restore(id);
      return res;
    }
    toast.success(t("signedOut"));
    router.refresh();
    return { ok: true };
  }

  async function revokeOthers(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    const ids = others.map((s) => s.id);
    ids.forEach(remove);
    const res = await gqlAction<{ revokeOtherSessions: number }, number>(
      `mutation { revokeOtherSessions }`,
      {},
      (d) => d.revokeOtherSessions,
    );
    if (!res.ok) {
      ids.forEach(restore);
      return res;
    }
    const n = res.data ?? 0;
    toast.success(
      n === 0 ? t("noneSignedIn") : t("signedOutOthers", { count: n }),
    );
    router.refresh();
    return { ok: true };
  }

  return (
    <div className="space-y-6">
      {current && <ThisDevice session={current} />}

      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className={titleClass.section}>
            <span className="inline-flex items-center gap-2">
              {t("others")}
              <InfoTip content={t("othersInfo")} docs="team.sessions" />
            </span>
          </h2>
          <ConfirmAction
            trigger={
              <Button
                variant="outline"
                size="sm"
                disabled={others.length === 0}
              >
                <LogOut className="size-4" />
                {t("signOutOthers")}
              </Button>
            }
            title={t("signOutOthersTitle")}
            description={t.rich("signOutOthersBody", {
              count: others.length,
              strong: (c) => <strong>{c}</strong>,
            })}
            confirmLabel={t("signThemOut")}
            variant="destructive"
            confirmDisabled={others.length === 0}
            optimistic
            onConfirm={revokeOthers}
          />
        </div>

        {others.length === 0 ? (
          <EmptyState
            graphic={<NoDevicesArt />}
            title={t("emptyTitle")}
            docs="team.sessions"
            description={t("emptyDescription")}
          />
        ) : (
          <div className="rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead
                    column="device"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("device")}
                  </SortableHead>
                  <SortableHead
                    column="ip"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("ip")}
                  </SortableHead>
                  <TableHead aria-sort={ariaSort(sorted.sort, "lastSeen")}>
                    <span className="inline-flex items-center gap-1">
                      <SortButton
                        column="lastSeen"
                        sort={sorted.sort}
                        onSort={sorted.toggle}
                      >
                        {t("lastSeen")}
                      </SortButton>
                      <InfoTip
                        content={t("lastSeenInfo")}
                        docs="team.sessions"
                      />
                    </span>
                  </TableHead>
                  <SortableHead
                    column="signedIn"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("signedIn")}
                  </SortableHead>
                  <TableHead className="w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <span className="flex items-center gap-3">
                        <DeviceMark os={s.os} browser={s.browser} />
                        <span className="font-medium">{deviceName(t, s)}</span>
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {s.ipAddress ?? t("unknown")}
                    </TableCell>
                    <TableCell
                      className="text-muted-foreground"
                      suppressHydrationWarning
                    >
                      {f.timeAgo(s.lastSeenAt)}
                    </TableCell>
                    <TableCell
                      className="text-muted-foreground"
                      suppressHydrationWarning
                    >
                      {f.timeAgo(s.createdAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <ConfirmAction
                        trigger={
                          <Button variant="ghost" size="sm">
                            {t("signOut")}
                          </Button>
                        }
                        title={t("signOutTitle")}
                        description={t("signOutBody", {
                          device: deviceName(t, s),
                        })}
                        confirmLabel={t("signItOut")}
                        variant="destructive"
                        optimistic
                        onConfirm={() => revoke(s.id)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}

function ThisDevice({ session }: { session: UserSessionDTO }) {
  const t = useTranslations("security.devices");
  const f = useFormats();
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center">
      <DeviceMark os={session.os} browser={session.browser} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">
            {deviceName(t, session)}
          </span>
          <Badge variant="secondary">{t("thisDevice")}</Badge>
        </p>
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {session.ipAddress ? `${session.ipAddress} · ` : ""}
          {t("signedInAgo", { when: f.timeAgo(session.createdAt) })}
        </p>
      </div>
    </div>
  );
}
