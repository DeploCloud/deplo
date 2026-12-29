"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Server as ServerIcon, TriangleAlert, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { SELF_PANEL_REFUSAL } from "@/lib/migration/self";
import { docsUrl } from "@/lib/docs";
import { useBrand } from "@/components/brand/brand-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CodeBlock } from "@/components/shared/code-block";
import { Input } from "@/components/ui/input";
import { KindCard } from "@/components/shared/kind-card";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { FieldLabel } from "@/components/ui/info-tip";
import { TargetSelect } from "../target-select";
import { TeamImagePicker } from "../team-image-picker";
import {
  PICKABLE_KINDS,
  SourceMark,
  useSourceCopy,
  type SourceKind,
} from "../sources";
import { StepShell } from "../step-shell";
import { Stagger } from "@/components/motion/stagger";
import type { QueuedTeam, TeamTarget } from "../queue";
import type { TargetTeam } from "../types";
import { Spinner } from "@/components/ui/spinner";

function ScanErrorLog({ log }: { log: string }) {
  const t = useTranslations("migrations.connect");
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        className="justify-self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        {t("viewLogs")}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("logTitle")}</DialogTitle>
            <DialogDescription>{t("logDescription")}</DialogDescription>
          </DialogHeader>
          <CodeBlock code={log} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ConnectStep({
  url,
  setUrl,
  apiKey,
  setApiKey,
  sameMachineHost,
  takeover,
  scanning,
  kind,
  forcedKind,
  setForcedKind,
  scanError,
  queue,
  targetTeams,
  adding,
  onAdd,
  onRetarget,
  onSetImage,
  onRemove,
  onSubmit,
  onBack,
}: {
  url: string;
  setUrl: (v: string) => void;
  apiKey: string;
  setApiKey: (v: string) => void;
  sameMachineHost: string;
  takeover: boolean;
  scanning: boolean;
  kind: SourceKind | null;
  forcedKind: SourceKind | null;
  setForcedKind: (v: SourceKind | null) => void;
  scanError: string | null;
  queue: QueuedTeam[];
  targetTeams: TargetTeam[];
  adding: boolean;
  onAdd: () => void;
  onRetarget: (i: number, target: TeamTarget) => void;
  onSetImage: (i: number, image: string | null) => void;
  onRemove: (i: number) => void;
  onSubmit: (e: React.FormEvent) => void;
  onBack?: () => void;
}) {
  const t = useTranslations("migrations.connect");
  const locale = useLocale();
  const { docsLinks } = useBrand();
  const tc = useTranslations("common");
  const ts = useTranslations("migrations.source");
  const copy = useSourceCopy(kind);
  const unit = copy.unit;
  const [scanHeadline, ...scanLines] = (scanError ?? "").split("\n");
  const scanLog = scanLines.join("\n\n");
  const busy = scanning || adding;
  const waiting = queue.filter((q) => q.status === "waiting").length;
  const label = scanning
    ? copy.scanBusy
    : waiting === 0
      ? copy.scanIdle
      : apiKey.trim()
        ? t("addThis", { unit })
        : t("continueWith", { unit, count: waiting });
  return (
    <StepShell
      hero
      title={copy.connectTitle}
      lead={t("lead")}
      stagger={takeover}
    >
      <form className="grid gap-4" onSubmit={onSubmit}>
        <Stagger active={takeover}>
          <div className="grid gap-2">
            <FieldLabel
              htmlFor="source-url"
              info={
                takeover
                  ? t("takeoverUrlInfo", { name: copy.name })
                  : kind === "deplo"
                    ? copy.urlInfo
                    : t.rich("sameMachine", {
                        info: copy.urlInfo,
                        url: `http://${sameMachineHost}:${copy.privatePort}`,
                        code: (c) => <code>{c}</code>,
                      })
              }
              docs={copy.docs}
            >
              {copy.urlLabel}
            </FieldLabel>
            <Input
              id="source-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={copy.urlPlaceholder}
              autoComplete="off"
              spellCheck={false}
              readOnly={takeover}
              className={takeover ? "opacity-60" : undefined}
            />
          </div>

          <div className="grid gap-2">
            <FieldLabel
              htmlFor="source-token"
              info={copy.tokenInfo}
              docs={copy.docs}
            >
              {copy.tokenLabel}
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                id="source-token"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={t("pasteKey")}
                autoComplete="off"
                spellCheck={false}
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                className="shrink-0"
                disabled={busy || !url.trim() || !apiKey.trim()}
                onClick={onAdd}
              >
                {adding && <Spinner className="size-4" />}
                {t("add")}
              </Button>
            </div>
          </div>

          {queue.length > 0 && (
            <div>
              <p className="text-sm font-medium">{t("teams")}</p>
              <ul className="mt-1 divide-y divide-border rounded-lg border border-border bg-background">
                {queue.map((q, i) => (
                  <li
                    key={`${q.sourceTeamId ?? ""}-${i}`}
                    className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
                  >
                    {q.target.kind === "new" && q.status === "waiting" ? (
                      <TeamImagePicker
                        name={q.name || copy.teamLabel}
                        image={q.image}
                        disabled={busy}
                        onChange={(image) => onSetImage(i, image)}
                      />
                    ) : (
                      <TeamAvatar
                        name={q.name || copy.teamLabel}
                        avatarUrl={null}
                        size="sm"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      {q.name || t("unnamed", { unit })}
                    </span>
                    {q.status === "done" && (
                      <Badge variant="success">{t("status.done")}</Badge>
                    )}
                    {q.status === "skipped" && (
                      <Badge variant="secondary">{t("status.skipped")}</Badge>
                    )}
                    {q.status === "stopped" && (
                      <Badge variant="secondary">{t("status.stopped")}</Badge>
                    )}
                    {q.status === "failed" && (
                      <Badge variant="destructive">{t("status.failed")}</Badge>
                    )}
                    {q.status === "waiting" && (
                      <>
                        <span className="text-muted-foreground">
                          {t("landsIn")}
                        </span>
                        <TargetSelect
                          value={q.target}
                          teams={targetTeams}
                          sourceName={q.name || t("unnamedInline", { unit })}
                          disabled={busy}
                          onChange={(target) => onRetarget(i, target)}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busy}
                          aria-label={
                            q.name
                              ? t("remove", { name: q.name })
                              : t("removeThis", { unit })
                          }
                          onClick={() => onRemove(i)}
                        >
                          <X className="size-4" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!takeover && kind !== "deplo" && (
            <div className="flex items-center justify-between gap-4 rounded-xl border p-3 backdrop-blur-lg">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <ServerIcon className="size-4 text-muted-foreground" />
                  {t("takeoverTitle")}
                  <BetaChip />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("takeoverHint", { name: copy.name })}
                </p>
              </div>
              {docsLinks && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  asChild
                >
                  <a
                    href={docsUrl("migration.takeover", locale)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("readDocs")}
                  </a>
                </Button>
              )}
            </div>
          )}

          {scanError && (
            <div className="grid gap-3 rounded-xl border border-destructive/40 bg-destructive-wash p-3 leading-relaxed">
              <div className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="grid min-w-0 gap-1">
                  <p className="text-sm text-muted-foreground">
                    {scanHeadline}
                  </p>
                  {scanLog && <ScanErrorLog log={scanLog} />}
                </div>
              </div>
              <div
                hidden={
                  takeover ||
                  queue.length > 0 ||
                  scanError === SELF_PANEL_REFUSAL ||
                  /^That (is a )?Deplo\b/.test(scanError) ||
                  /^deplo_/.test(apiKey.trim())
                }
              >
                <p className="text-sm font-medium">{t("whichOne")}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {PICKABLE_KINDS.map((k) => (
                    <KindCard
                      key={k}
                      selected={forcedKind === k}
                      onSelect={() => setForcedKind(k)}
                      icon={<SourceMark kind={k} />}
                      title={ts(`${k}.name`)}
                      caption={t(`caption.${k}`)}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          <div
            className={cn("flex", onBack ? "justify-between" : "justify-end")}
          >
            {onBack && (
              <Button type="button" variant="outline" onClick={onBack}>
                {tc("back")}
              </Button>
            )}
            <Button
              type="submit"
              disabled={
                busy || !url.trim() || (waiting === 0 && !apiKey.trim())
              }
            >
              {busy && <Spinner className="size-4" />}
              {label}
            </Button>
          </div>
        </Stagger>
      </form>
    </StepShell>
  );
}
