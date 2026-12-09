"use client";

import * as React from "react";
import { Info, LifeBuoy, OctagonAlert, TriangleAlert } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import { cn } from "@/lib/utils";
import type { Messages } from "@/lib/i18n/catalog";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { PanelMoveGraphic } from "@/components/settings/panel-move-graphic";
import { Spinner } from "@/components/ui/spinner";

type Impact = {
  url: string;
  currentUrl: string;
  hostChanges: boolean;
  schemeChanges: boolean;
  losesHttps: boolean;
  panelFallbackUrl: string | null;
  passkeys: number;
  passkeyPeople: number;
  sessions: number;
  sessionPeople: number;
  deployHooks: number;
  mcpConnections: number;
  registrationLinks: number;
  pendingServers: number;
  pushSubscriptions: number;
};

type Counted = { url: string; impact: Impact | null; error: string | null };

export type ImpactSeverity = "critical" | "manual" | "minor";

export type ImpactNote = { severity: ImpactSeverity; text: string };

type Row = ImpactNote & { weight: number };

const TIERS = [
  {
    severity: "critical",
    icon: OctagonAlert,
    tone: "text-destructive",
    box: "border-destructive/40 bg-destructive-wash",
    dot: "bg-destructive",
    body: "",
  },
  {
    severity: "manual",
    icon: TriangleAlert,
    tone: "text-warning",
    box: "border-warning/40 bg-warning-wash",
    dot: "bg-warning",
    body: "",
  },
  {
    severity: "minor",
    icon: Info,
    tone: "text-muted-foreground",
    box: "border-border bg-surface",
    dot: "bg-ring",
    body: "text-muted-foreground",
  },
] as const;

const IMPACT_QUERY = /* GraphQL */ `
  query PanelAddressImpact($url: String!) {
    panelAddressImpact(url: $url) {
      url
      currentUrl
      hostChanges
      schemeChanges
      losesHttps
      panelFallbackUrl
      passkeys
      passkeyPeople
      sessions
      sessionPeople
      deployHooks
      mcpConnections
      registrationLinks
      pendingServers
      pushSubscriptions
    }
  }
`;

type ImpactWords = ReturnType<
  typeof createTranslator<Messages, "platform.impact">
>;

export function PanelAddressDialog({
  open,
  onOpenChange,
  url,
  title,
  confirmLabel,
  notes,
  successMessage,
  unchangedDescription,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  url: string;
  title: string;
  confirmLabel: string;
  notes?: ImpactNote[];
  successMessage?: string;
  /** What to say when the address stays the same but the move still changes something. */
  unchangedDescription?: string;
  onConfirm: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("platform.impact");
  const tc = useTranslations("common");
  const [result, setResult] = React.useState<Counted | null>(null);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const load = () =>
      void gqlAction<{ panelAddressImpact: Impact }, Impact>(
        IMPACT_QUERY,
        { url },
        (d) => d.panelAddressImpact,
      ).then((res) => {
        if (cancelled) return;
        setResult({
          url,
          impact: res.ok ? (res.data ?? null) : null,
          error: res.ok ? null : res.error,
        });
      });
    const timer = setTimeout(load, open ? 0 : 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url, open]);

  const counted = result?.url === url ? result : null;
  const impact = counted?.impact ?? null;
  const failed = counted?.error ?? null;
  const loading = !counted;
  const busy = pending || loading;
  const unchanged = !!impact && !impact.hostChanges && !impact.schemeChanges;
  const rows = React.useMemo(
    () =>
      [
        ...(impact ? countedRows(t, impact) : []),
        ...(notes ?? []).map(asRow),
      ].sort(
        (a, b) =>
          tierIndex(a.severity) - tierIndex(b.severity) || b.weight - a.weight,
      ),
    [impact, notes, t],
  );

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    startTransition(async () => {
      const res = await onConfirm();
      if (res.ok) {
        if (successMessage) toast.success(successMessage);
        onOpenChange(false);
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl">
        <form className="grid grid-cols-[minmax(0,1fr)]" onSubmit={onSubmit}>
          <div className="flex justify-center border-b border-border bg-surface px-6 pt-7 pb-5">
            <PanelMoveGraphic />
          </div>

          <AnimatedHeight
            className="grid grid-cols-[minmax(0,1fr)] gap-5 p-6"
            scroll={false}
          >
            <DialogHeader className="space-y-2">
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="leading-relaxed">
                {unchanged
                  ? (unchangedDescription ?? t("unchanged"))
                  : rows.length > 0
                    ? summarise(t, rows)
                    : t("everything")}
              </DialogDescription>
            </DialogHeader>

            {failed && (
              <p className="rounded-xl border border-destructive/40 bg-destructive-wash p-4 text-sm text-destructive">
                {failed}
              </p>
            )}

            {TIERS.map((tier) => {
              const group = rows.filter((r) => r.severity === tier.severity);
              if (group.length === 0) return null;
              const Icon = tier.icon;
              return (
                <section
                  key={tier.severity}
                  className={cn("rounded-xl border p-4", tier.box)}
                >
                  <p
                    className={cn(
                      "flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase",
                      tier.tone,
                    )}
                  >
                    <Icon className="size-3.5" />
                    {t(`tier.${tier.severity}`)}
                  </p>
                  <ul className="mt-3 space-y-2.5">
                    {group.map((row) => (
                      <li
                        key={row.text}
                        className={cn(
                          "flex items-start gap-2.5 text-sm leading-relaxed",
                          tier.body,
                        )}
                      >
                        <span
                          className={cn(
                            "mt-[0.55em] size-1.5 shrink-0 rounded-full",
                            tier.dot,
                          )}
                        />
                        <span>{row.text}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}

            {impact && !unchanged && rows.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t("nothingTied")}
              </p>
            )}

            {impact?.panelFallbackUrl && (
              <p className="flex items-start gap-2.5 rounded-xl bg-surface p-3 text-sm text-muted-foreground">
                <LifeBuoy className="mt-0.5 size-4 shrink-0" />
                <span>
                  {t.rich("getBackIn", {
                    url: impact.panelFallbackUrl,
                    mono: (c) => (
                      <span className="font-mono break-all text-foreground">
                        {c}
                      </span>
                    ),
                  })}
                </span>
              </p>
            )}

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                {tc("cancel")}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={busy}
                aria-busy={busy}
                aria-label={busy ? confirmLabel : undefined}
              >
                <span className="grid place-items-center">
                  <span
                    className={cn(
                      "col-start-1 row-start-1",
                      busy && "invisible",
                    )}
                  >
                    {confirmLabel}
                  </span>
                  {busy && (
                    <Spinner className="col-start-1 row-start-1 size-4" />
                  )}
                </span>
              </Button>
            </DialogFooter>
          </AnimatedHeight>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const tierIndex = (s: ImpactSeverity) =>
  TIERS.findIndex((t) => t.severity === s);

const asRow = (note: ImpactNote): Row => ({ ...note, weight: 0 });

function summarise(t: ImpactWords, rows: Row[]): string {
  return TIERS.map((tier) => {
    const count = rows.filter((r) => r.severity === tier.severity).length;
    return count === 0 ? null : t(`summary.${tier.severity}`, { count });
  })
    .filter(Boolean)
    .join(" · ");
}

function countedRows(t: ImpactWords, impact: Impact): Row[] {
  const originDies = impact.hostChanges || impact.losesHttps;
  const rows: Row[] = [];

  if (originDies && impact.passkeys > 0)
    rows.push({
      severity: "critical",
      weight: impact.passkeyPeople,
      text: t("rows.passkeys", {
        passkeys: impact.passkeys,
        people: impact.passkeyPeople,
      }),
    });

  if (impact.losesHttps)
    rows.push({
      severity: "critical",
      weight: 0,
      text: t("rows.losesHttps"),
    });

  if (impact.deployHooks > 0)
    rows.push({
      severity: "manual",
      weight: impact.deployHooks,
      text: t("rows.deployHooks", { count: impact.deployHooks }),
    });

  if (impact.registrationLinks > 0)
    rows.push({
      severity: "manual",
      weight: impact.registrationLinks,
      text: t("rows.inviteLinks", { count: impact.registrationLinks }),
    });

  if (impact.pushSubscriptions > 0)
    rows.push({
      severity: "manual",
      weight: impact.pushSubscriptions,
      text: t("rows.push", { count: impact.pushSubscriptions }),
    });

  if (impact.mcpConnections > 0)
    rows.push({
      severity: "manual",
      weight: impact.mcpConnections,
      text: t("rows.mcp", { count: impact.mcpConnections }),
    });

  if (impact.pendingServers > 0)
    rows.push({
      severity: "manual",
      weight: impact.pendingServers,
      text: t("rows.servers", { count: impact.pendingServers }),
    });

  if (originDies && impact.sessions > 0)
    rows.push({
      severity: "minor",
      weight: impact.sessionPeople,
      text: t("rows.sessions", {
        sessions: impact.sessions,
        people: impact.sessionPeople,
      }),
    });

  return rows;
}
