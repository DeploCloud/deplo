"use client";

import * as React from "react";
import {
  useFormatter,
  useTranslations,
  type createTranslator,
} from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Clock, LinkIcon, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RevealChip } from "@/components/shared/reveal-chip";
import { RowActions } from "@/components/shared/row-actions";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import type { RegistrationLinkDTO } from "@/lib/data/members/registration-links";
import { useFormats, type Formatter } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/catalog";

const REVEAL = /* GraphQL */ `
  mutation ($id: ID!) {
    revealRegistrationLink(id: $id)
  }
`;

export function RegistrationLinkRow({
  link,
  onRemoved,
  onRestored,
}: {
  link: RegistrationLinkDTO;
  onRemoved?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations("platform.registrationLink");
  const router = useRouter();
  const [revealed, setRevealed] = React.useState(false);
  const [value, setValue] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [revoking, startRevoke] = React.useTransition();

  const left = useTimeLeft(link.expiresAt);
  const expired = left != null && left.ms <= 0;
  const canReveal = link.canReveal && !expired;

  const resolve = React.useCallback(async () => {
    if (value !== null) return value;
    setPending(true);
    const res = await gqlAction<{ revealRegistrationLink: string }, string>(
      REVEAL,
      { id: link.id },
      (d) => d.revealRegistrationLink,
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return null;
    }
    setValue(res.data ?? null);
    return res.data ?? null;
  }, [link.id, value]);

  function toggle() {
    if (revealed) {
      setRevealed(false);
      return;
    }
    void resolve().then((v) => {
      if (v !== null) setRevealed(true);
    });
  }

  function revoke() {
    onRemoved?.();
    startRevoke(async () => {
      const res = await gqlAction(
        `mutation ($id: ID!) { revokeRegistrationLink(id: $id) }`,
        { id: link.id },
      );
      if (res.ok) toast.success(t("revoked"));
      else {
        onRestored?.();
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  const scope =
    link.mode === "existing_teams"
      ? link.teamNames.length > 0
        ? t("joins", { teams: link.teamNames.join(", ") })
        : t("joinsPreassigned")
      : t("ownTeam");

  return (
    <div
      className={cn(
        "rounded-xl border p-3",
        expired ? "border-destructive/30 bg-destructive-wash" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full",
            expired ? "bg-destructive-wash-strong" : "bg-muted",
          )}
        >
          <LinkIcon
            className={cn(
              "size-4",
              expired ? "text-destructive" : "text-muted-foreground",
            )}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{t("title")}</p>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {t("createdBy", { name: link.createdBy, scope })}
              </p>
            </div>
            <RowActions
              title={t("title")}
              actions={[
                {
                  label: t("revoke"),
                  icon: Trash2,
                  destructive: true,
                  disabled: revoking,
                  onSelect: revoke,
                },
              ]}
            >
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={revoke}
                  disabled={revoking}
                >
                  {t("revoke")}
                </Button>
              </div>
            </RowActions>
          </div>

          <RevealChip
            value={value}
            revealed={revealed}
            onToggle={canReveal ? toggle : undefined}
            onCopy={resolve}
            copyLabel={t("copy")}
            pending={pending}
            placeholder={link.linkMasked}
            locked={!canReveal}
            lockedHint={expired ? t("expiredHint") : t("oldHint")}
            labels={{
              reveal: t("reveal"),
              hide: t("hide"),
            }}
          />

          <Expiry expiresAt={link.expiresAt} left={left} />
        </div>
      </div>
    </div>
  );
}

function Expiry({
  expiresAt,
  left,
}: {
  expiresAt: string;
  left: TimeLeft | null;
}) {
  const t = useTranslations("platform.registrationLink");
  const f = useFormats();
  const format = useFormatter();
  if (!left) return <p className="h-4" />;
  const expired = left.ms <= 0;
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-xs",
        expired
          ? "text-destructive"
          : left.ms < 60 * 60_000
            ? "text-amber-600 dark:text-amber-400"
            : "text-muted-foreground",
      )}
    >
      <Clock className="size-3 shrink-0" aria-hidden />
      {expired
        ? t("expired", { ago: f.timeAgo(expiresAt) })
        : t.rich("expires", {
            left: left.label,
            at: atClock(expiresAt, format, t),
            b: (c) => <span className="font-medium tabular-nums">{c}</span>,
          })}
    </p>
  );
}

interface TimeLeft {
  ms: number;
  label: string;
}

function useTimeLeft(expiresAt: string): TimeLeft | null {
  const [left, setLeft] = React.useState<TimeLeft | null>(null);

  React.useEffect(() => {
    const target = Date.parse(expiresAt);
    const tick = () => {
      const ms = target - Date.now();
      setLeft({ ms, label: formatLeft(ms) });
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  return left;
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

export function atClock(
  iso: string,
  format: Formatter,
  t: ReturnType<typeof createTranslator<Messages, "platform.registrationLink">>,
): string {
  const date = new Date(iso);
  const time = format.dateTime(date, { hour: "2-digit", minute: "2-digit" });
  const day = format.dateTime(date, { day: "numeric", month: "short" });
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  const dayAfter = new Date(midnight);
  dayAfter.setDate(dayAfter.getDate() + 1);
  const key =
    date < midnight ? "atToday" : date < dayAfter ? "atTomorrow" : "atDay";
  return t(key, { day, time });
}
