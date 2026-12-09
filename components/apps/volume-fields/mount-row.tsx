"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  ChevronDown,
  CornerDownRight,
  ShieldAlert,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { CopyButton } from "@/components/shared/copy-button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  VOLUME_KINDS,
  VOLUME_KIND_ORDER,
  volumeKinds,
  deriveVolumeName,
  derivedMountPath,
  effectiveMountPath,
  filesPathFromMountPath,
  kindOf,
  metaOf,
  namedVolumeTarget,
  normalizeFilesPath,
  volumeReadout,
  type VolumeKind,
} from "@/lib/apps/volume-model";
import { Collapse } from "@/components/shared/collapse";
import { cn } from "@/lib/utils";
import type { MountPropagation, VolumeMount } from "@/lib/types/container";
import { DocsLink } from "@/components/ui/docs-link";
import { KIND_ICON, KindCard } from "./kind-picker";
import { Field } from "./field";

// Radix forbids an empty item value, so "stored as absent" needs a sentinel of its own.
const SERVICE_AUTO = "auto";

const PROPAGATION_NONE = "none";

export function IdentityLine({
  mount,
  containerWorkdir,
}: {
  mount: VolumeMount;
  containerWorkdir?: string | null;
}) {
  const kind = kindOf(mount);
  const meta = VOLUME_KINDS[kind];
  const path = effectiveMountPath(mount, containerWorkdir);
  const source =
    kind === "host"
      ? (mount.hostPath ?? "").trim()
      : kind === "app"
        ? (mount.projectPath ?? "").trim()
        : (mount.name ?? "").trim() || (path ? deriveVolumeName(path) : "");
  const shown = kind === "app" && source ? `Files/${source}` : source;
  const dim = "text-muted-foreground/60";
  return (
    <span className="min-w-0 truncate font-mono text-xs text-foreground">
      <span className={shown ? undefined : dim}>
        {shown || meta.sourcePlaceholder}
      </span>
      <span className="px-1.5 text-muted-foreground">→</span>
      <span className={path ? undefined : dim}>
        {path || (kind === "app" ? "/etc/nginx/nginx.conf" : "/data")}
      </span>
    </span>
  );
}

export function MountRow({
  mount,
  slug,
  problem,
  expanded,
  onToggle,
  pickService,
  composeServices,
  defaultComposeService,
  canMountHostVolumes,
  containerWorkdir,
  fileContent,
  onChange,
  onKindChange,
  onRemove,
}: {
  mount: VolumeMount;
  slug: string;
  problem: { field: "source" | "mountPath"; message: string } | null;
  expanded: boolean;
  onToggle: () => void;
  pickService: boolean;
  composeServices: string[];
  defaultComposeService?: string | null;
  canMountHostVolumes: boolean;
  containerWorkdir?: string | null;
  fileContent?: (mount: VolumeMount) => React.ReactNode;
  onChange: (patch: Partial<VolumeMount>) => void;
  onKindChange: (kind: VolumeKind) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("app.volumes");
  const tg = useTranslations("permissions.grants");
  const bindPermission = tg("mountHostVolumes");
  const kind = kindOf(mount);
  const meta = metaOf(mount, t);
  const Icon = KIND_ICON[kind];
  const blockedBind = kind === "host" && !canMountHostVolumes;
  const readOnlyId = React.useId();

  const [sourceStartedEmpty] = React.useState(
    () => normalizeFilesPath(mount.projectPath) === "",
  );
  const [sourceEdited, setSourceEdited] = React.useState(false);
  const derivesSource = kind === "app" && sourceStartedEmpty && !sourceEdited;

  const sourceValue =
    kind === "host"
      ? (mount.hostPath ?? "")
      : kind === "app"
        ? (mount.projectPath ?? "")
        : mount.name;
  const setSource = (value: string) => {
    setSourceEdited(true);
    onChange(
      kind === "host"
        ? { hostPath: value }
        : kind === "app"
          ? { projectPath: value }
          : { name: value },
    );
  };

  const target = namedVolumeTarget(mount, slug, containerWorkdir);
  const derived = derivedMountPath(mount, containerWorkdir);

  return (
    <li className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={t("edit", { kind: meta.label })}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <Badge variant={meta.chip} className="shrink-0 gap-1.5">
            <Icon className="size-3" />
            {meta.label}
          </Badge>
          <IdentityLine mount={mount} containerWorkdir={containerWorkdir} />
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {mount.origin && (
              <Badge variant="muted">
                {mount.origin === "image"
                  ? t("fromImage")
                  : t("unnamedInCompose")}
              </Badge>
            )}
            {mount.readOnly && <Badge variant="muted">{t("readOnly")}</Badge>}
            {blockedBind && (
              <Badge variant="warning">{t("needsPermission")}</Badge>
            )}
            <ChevronDown
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                expanded && "rotate-180",
              )}
            />
          </span>
        </button>
        <SimpleTooltip content={t("removeTip")} side="left">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("remove")}
            className="shrink-0 text-muted-foreground"
            onClick={onRemove}
          >
            <Trash2 className="size-4" />
          </Button>
        </SimpleTooltip>
      </div>

      <Collapse open={expanded}>
        <>
          <div className="space-y-2.5 border-t border-border p-4">
            <FieldLabel
              className="text-xs"
              info={
                <span className="space-y-1.5">
                  {VOLUME_KIND_ORDER.map((k) => (
                    <span key={k} className="block">
                      <strong className="font-medium">
                        {volumeKinds(t)[k].label}
                      </strong>{" "}
                      {t(`kinds.${k}.tooltip`, { permission: bindPermission })}
                    </span>
                  ))}
                </span>
              }
              docs="storage.overview"
            >
              {t("where")}
            </FieldLabel>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
              {VOLUME_KIND_ORDER.map((k) => (
                <KindCard
                  key={k}
                  kind={k}
                  selected={k === kind}
                  canMountHostVolumes={canMountHostVolumes}
                  onSelect={() => onKindChange(k)}
                />
              ))}
            </div>
          </div>

          <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
            {blockedBind && (
              <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-wash-strong px-3 py-2 text-xs text-warning sm:col-span-2">
                <ShieldAlert className="mt-px size-3.5 shrink-0" />
                {t("bindBlocked", { permission: bindPermission })}{" "}
                <DocsLink topic="hostAccess.grant" />
              </p>
            )}
            <Field
              label={meta.sourceLabel}
              optional={kind === "named" && mount.mountPath.trim() !== ""}
              info={meta.sourceTooltip}
              docs="storage.source"
              value={sourceValue}
              onChange={setSource}
              placeholder={meta.sourcePlaceholder}
              prefix={kind === "app" ? "Files /" : undefined}
              invalid={problem?.field === "source"}
            />
            <Field
              label={t("path.label")}
              optional={derived !== ""}
              info={
                containerWorkdir
                  ? kind === "app"
                    ? t("path.fileWorkdir", { workdir: containerWorkdir })
                    : t("path.storageWorkdir", { workdir: containerWorkdir })
                  : kind === "app"
                    ? t("path.file")
                    : t("path.storage")
              }
              docs="storage.mountPath"
              value={mount.mountPath}
              onChange={(value) =>
                onChange(
                  derivesSource
                    ? {
                        mountPath: value,
                        projectPath: filesPathFromMountPath(value),
                      }
                    : { mountPath: value },
                )
              }
              placeholder={
                derived ||
                (kind === "app"
                  ? containerWorkdir
                    ? `${containerWorkdir}/config.toml`
                    : "/etc/nginx/nginx.conf"
                  : containerWorkdir
                    ? `${containerWorkdir}/uploads`
                    : "/data")
              }
              invalid={problem?.field === "mountPath"}
            />

            {kind === "app" && fileContent?.(mount)}

            {pickService && (
              <div className="space-y-1.5 sm:col-span-2">
                <FieldLabel
                  className="text-xs"
                  info={t("service.info")}
                  docs="storage.container"
                >
                  {t("service.label")}
                </FieldLabel>
                <Select
                  value={(mount.service ?? "") || SERVICE_AUTO}
                  onValueChange={(s) =>
                    onChange({ service: s === SERVICE_AUTO ? "" : s })
                  }
                >
                  <SelectTrigger className="text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SERVICE_AUTO}>
                      {defaultComposeService
                        ? t("service.automaticNamed", {
                            service: defaultComposeService,
                          })
                        : t("service.automatic")}
                    </SelectItem>
                    {composeServices.map((s) => (
                      <SelectItem key={s} value={s} className="font-mono">
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {kind === "host" && (
              <div className="space-y-1.5 sm:col-span-2">
                <FieldLabel
                  className="text-xs"
                  info={t("propagation.info")}
                  docs="storage.overview"
                >
                  {t("propagation.label")}
                </FieldLabel>
                <Select
                  value={mount.propagation ?? PROPAGATION_NONE}
                  onValueChange={(p) =>
                    onChange({
                      propagation:
                        p === PROPAGATION_NONE
                          ? undefined
                          : (p as MountPropagation),
                    })
                  }
                >
                  <SelectTrigger className="text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PROPAGATION_NONE}>
                      {t("propagation.rprivate")}
                    </SelectItem>
                    <SelectItem value="rslave">
                      {t("propagation.rslave")}
                    </SelectItem>
                    <SelectItem value="rshared">
                      {t("propagation.rshared")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 sm:col-span-2">
              <FieldLabel
                htmlFor={readOnlyId}
                className="cursor-pointer text-xs font-normal"
                info={t("readOnlyInfo")}
                docs="storage.overview"
              >
                {t("readOnlyLabel")}
              </FieldLabel>
              <Switch
                id={readOnlyId}
                checked={mount.readOnly}
                onCheckedChange={(c) => onChange({ readOnly: c })}
              />
            </div>
          </div>

          <div className="space-y-1.5 border-t border-border bg-surface px-4 py-2.5">
            {problem ? (
              <p className="flex items-start gap-2 text-xs text-destructive">
                <TriangleAlert className="mt-px size-3.5 shrink-0" />
                {problem.message}
              </p>
            ) : (
              <>
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <CornerDownRight className="mt-px size-3.5 shrink-0" />
                  {volumeReadout(mount, slug, t, containerWorkdir)}
                </p>
                {meta.targetLabel && target && (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-[1.125rem] text-xs text-muted-foreground">
                    {meta.targetLabel}
                    <code className="min-w-0 rounded bg-background px-1.5 py-0.5 font-mono break-all text-foreground">
                      {target}
                    </code>
                    <CopyButton value={target} />
                    {!mount.name.trim() && <span>{t("nameFromPath")}</span>}
                    <InfoTip content={t("nameInfo")} docs="storage.source" />
                  </p>
                )}
              </>
            )}
          </div>
        </>
      </Collapse>
    </li>
  );
}
