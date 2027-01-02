"use client";

import * as React from "react";
import { Ban, Search, Lock, ShieldAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { Collapse } from "@/components/shared/collapse";
import { cn } from "@/lib/utils";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import {
  CAPABILITY_CATEGORIES,
  CAPABILITY_META,
  capabilitySearchText,
} from "@/lib/capabilities";
import type { ExtensionPermissionGroup } from "@/lib/data/roles/extension-grants";
import { ExtensionIcon } from "@/components/layout/extension-pages";
import { useHasOrigin, useOutsidePlan } from "@/components/teams/team-plan";

/** The function permissions of installed extensions, one group each, under the capabilities. */
interface ExtensionPicks {
  groups: ExtensionPermissionGroup[];
  granted: string[];
  onChange: (names: string[]) => void;
  // Out of the role's reach, struck through like a muted capability.
  muted: string[];
}

const OPTIONAL = ALL_CAPABILITIES.filter((c) => c !== "view");

/** A typical role's spread for skeletons: something in every category, none full. */
export const PARTIAL_CAPABILITIES: Capability[] = [
  "view",
  ...CAPABILITY_CATEGORIES.map((c) => c.caps[0]),
  "delete_apps",
];

/** Extension permissions, whatever their order. */
export function sameNames(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((n) => b.includes(n));
}

/** A group's name and count stay in sight; its permissions open under them. */
function Group({
  label,
  icon,
  description,
  granted,
  total,
  open,
  onToggle,
  action,
  loading = false,
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  description?: string;
  granted: number;
  total: number;
  open: boolean;
  /** Without it the group is always open. */
  onToggle?: () => void;
  action?: React.ReactNode;
  loading?: boolean;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const heading = (
    <>
      {onToggle && (
        <ExpandChevron
          open={open}
          className="size-4 shrink-0 text-muted-foreground"
        />
      )}
      {icon}
      <span className="min-w-0 text-sm leading-tight font-medium break-words">
        {label}
      </span>
      <Bone box loading={loading}>
        <Badge
          variant={granted === 0 ? "muted" : "secondary"}
          className="tabular-nums"
        >
          {granted}/{total}
        </Badge>
      </Bone>
      {description && (
        <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground @lg:block">
          {description}
        </span>
      )}
    </>
  );
  const row = "flex min-w-0 flex-1 items-center gap-2 py-2 ps-3 text-start";
  return (
    <section className="@container overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-2 bg-surface pe-3">
        <h4 className="flex min-w-0 flex-1">
          {onToggle ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={onToggle}
              className={cn(
                row,
                "rounded-lg transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
              )}
            >
              {heading}
            </button>
          ) : (
            <span className={row}>{heading}</span>
          )}
        </h4>
        {action}
      </div>
      <Collapse open={open}>
        <div
          id={id}
          className="divide-y divide-border/60 border-t border-border"
        >
          {children}
        </div>
      </Collapse>
    </section>
  );
}

function SelectAll({ on, onClick }: { on: boolean; onClick: () => void }) {
  const t = useTranslations("permissions.picker");
  return (
    <button
      type="button"
      onClick={onClick}
      className="max-w-20 shrink-0 rounded text-end text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none @lg:max-w-none"
    >
      {on ? t("unselectAll") : t("selectAll")}
    </button>
  );
}

export function PermissionPicker({
  capabilities,
  onChange,
  disabled = false,
  hint,
  muted,
  unavailable,
  extensions,
  scroll = false,
  collapsible = false,
  loading = false,
}: {
  extensions?: ExtensionPicks;
  loading?: boolean;
  capabilities: Capability[];
  onChange: (caps: Capability[]) => void;
  disabled?: boolean;
  hint?: string;
  scroll?: boolean;
  /** Groups start closed, and a search opens the ones it matches. */
  collapsible?: boolean;
  muted?: { caps: Capability[]; reason: string };
  /** What can't be ticked here; the team picker defaults to what its plan leaves out. */
  unavailable?: readonly Capability[];
}) {
  const t = useTranslations("permissions");
  const outsidePlan = useOutsidePlan();
  const outside = t(useHasOrigin() ? "picker.notInPlan" : "picker.notAllowed");
  const blockedKey = (unavailable ?? outsidePlan).join(",");
  const blocked = React.useMemo(
    () => new Set(blockedKey ? blockedKey.split(",") : []),
    [blockedKey],
  );
  const [query, setQuery] = React.useState("");
  const [opened, setOpened] = React.useState<readonly string[]>([]);
  const enabled = React.useMemo(() => new Set(capabilities), [capabilities]);
  const mutedKey = muted?.caps.join(",") ?? "";
  const silenced = React.useMemo(
    () => new Set(mutedKey ? (mutedKey.split(",") as Capability[]) : []),
    [mutedKey],
  );

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = React.useCallback(
    (cap: Capability) => {
      if (terms.length === 0) return true;
      // The English words match too, so a term from the docs still finds it.
      const text =
        `${capabilitySearchText(cap)} ${t(`caps.${cap}.label`)} ${t(`caps.${cap}.description`)} ${t(`caps.${cap}.keywords`)}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    },
    [terms, t],
  );

  const groupState = (key: string) => {
    if (!collapsible || terms.length > 0) return { open: true };
    const open = opened.includes(key);
    return {
      open,
      onToggle: () =>
        setOpened((was) =>
          open ? was.filter((k) => k !== key) : [...was, key],
        ),
    };
  };

  const sections = CAPABILITY_CATEGORIES.map((cat) => ({
    ...cat,
    shown: cat.caps.filter(matches),
  })).filter((cat) => cat.shown.length > 0);
  const viewShown = matches("view");
  const extensionSections = (extensions?.groups ?? [])
    .map((g) => ({
      ...g,
      shown: g.permissions.filter((p) =>
        terms.every((term) =>
          `${g.name} ${p.label} ${p.name}`.toLowerCase().includes(term),
        ),
      ),
    }))
    .filter((g) => g.shown.length > 0);
  const shownCount =
    sections.reduce((n, s) => n + s.shown.length, 0) +
    extensionSections.reduce((n, s) => n + s.shown.length, 0) +
    (viewShown ? 1 : 0);
  const extensionGranted = new Set(extensions?.granted ?? []);
  const extensionMuted = new Set(extensions?.muted ?? []);

  function setExtensions(names: string[], on: boolean) {
    if (disabled || !extensions) return;
    const next = new Set(extensions.granted);
    for (const n of names) {
      if (on) next.add(n);
      else next.delete(n);
    }
    extensions.onChange([...next]);
  }
  // Instance reach is shown but given to nobody: only an instance admin uses it.
  const givableNames = (extensions?.groups ?? []).flatMap((g) =>
    g.permissions.filter((p) => p.reach !== "instance").map((p) => p.name),
  );
  const grantedCount =
    capabilities.filter((c) => c !== "view").length +
    givableNames.filter((n) => extensionGranted.has(n)).length;

  function write(next: Set<Capability>) {
    next.add("view");
    onChange(ALL_CAPABILITIES.filter((c) => next.has(c)));
  }

  function toggle(cap: Capability, on: boolean) {
    if (disabled || cap === "view" || blocked.has(cap)) return;
    const next = new Set(capabilities);
    if (on) next.add(cap);
    else next.delete(cap);
    write(next);
  }

  function setMany(caps: Capability[], on: boolean) {
    if (disabled) return;
    const next = new Set(capabilities);
    for (const c of caps) {
      if (blocked.has(c)) continue;
      if (on) next.add(c);
      else next.delete(c);
    }
    write(next);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">{t("picker.title")}</h3>
          <InfoTip
            content={hint ?? t("picker.hint")}
            docs="capabilities.reference"
          />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            <Bone loading={loading}>
              {t("picker.granted", {
                granted: grantedCount,
                total: OPTIONAL.length + givableNames.length,
              })}
            </Bone>
          </span>
          {!disabled && grantedCount > 0 && (
            <Bone box loading={loading}>
              <button
                type="button"
                onClick={() => {
                  setMany(OPTIONAL, false);
                  setExtensions(givableNames, false);
                }}
                className="rounded font-medium transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {t("picker.clearAll")}
              </button>
            </Bone>
          )}
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("picker.search")}
          aria-label={t("picker.search")}
          className="pr-9 pl-9"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label={t("picker.clearSearch")}
            className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {sections.length === 0 && extensionSections.length === 0 && !viewShown ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
          {t("picker.noMatch")}
        </p>
      ) : (
        <div
          className={cn(
            "space-y-3",
            scroll &&
              "focus-safe-scroll max-h-[min(24rem,40dvh)] overflow-y-auto",
          )}
        >
          {sections.map((cat) => {
            const granted = cat.caps.filter((c) => enabled.has(c)).length;
            const allShownOn = cat.shown
              .filter((c) => !blocked.has(c))
              .every((c) => enabled.has(c));
            return (
              <Group
                key={cat.key}
                {...groupState(cat.key)}
                label={t(`categories.${cat.key}.label`)}
                description={t(`categories.${cat.key}.description`)}
                granted={granted}
                total={cat.caps.length}
                loading={loading}
                action={
                  !disabled && (
                    <Bone box loading={loading} className="shrink-0">
                      <SelectAll
                        on={allShownOn}
                        onClick={() => setMany(cat.shown, !allShownOn)}
                      />
                    </Bone>
                  )
                }
              >
                {cat.shown.map((cap) => {
                  const meta = CAPABILITY_META[cap];
                  const id = `perm-${cap}`;
                  const off = blocked.has(cap);
                  const why = off
                    ? outside
                    : silenced.has(cap)
                      ? muted?.reason
                      : undefined;
                  return (
                    <label
                      key={cap}
                      htmlFor={id}
                      className={cn(
                        "flex items-start gap-3 px-3 py-2.5 transition-colors",
                        disabled || off
                          ? "cursor-default"
                          : "cursor-pointer hover:bg-accent",
                      )}
                    >
                      <Bone box loading={loading} className="mt-0.5 rounded-sm">
                        <Checkbox
                          id={id}
                          checked={enabled.has(cap)}
                          disabled={disabled || off}
                          onCheckedChange={(v) => toggle(cap, v === true)}
                          className={loading ? undefined : "mt-0.5"}
                        />
                      </Bone>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "text-sm leading-tight font-medium",
                              why &&
                                "text-muted-foreground line-through decoration-muted-foreground/60",
                            )}
                          >
                            {t(`caps.${cap}.label`)}
                          </span>
                          {why && (
                            <SimpleTooltip content={why}>
                              <span className="leading-none text-muted-foreground">
                                <Ban
                                  className="size-3.5"
                                  aria-label={
                                    off ? outside : t("picker.outOfReach")
                                  }
                                />
                              </span>
                            </SimpleTooltip>
                          )}
                          {meta.sensitive && (
                            <SimpleTooltip content={t("picker.sensitiveTip")}>
                              <span className="leading-none text-amber-500">
                                <ShieldAlert
                                  className="size-3.5"
                                  aria-label={t("picker.sensitive")}
                                />
                              </span>
                            </SimpleTooltip>
                          )}
                        </span>
                        <span className="block text-xs leading-snug text-balance text-muted-foreground">
                          {t(`caps.${cap}.description`)}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </Group>
            );
          })}
          {viewShown && (
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="flex items-start gap-3 px-3 py-2.5">
                <Checkbox
                  checked
                  disabled
                  aria-label={t("picker.alwaysGrantedLabel", {
                    permission: t("caps.view.label"),
                  })}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm leading-tight font-medium">
                      {t("caps.view.label")}
                    </span>
                    <SimpleTooltip content={t("picker.alwaysGrantedTip")}>
                      <span className="leading-none text-muted-foreground">
                        <Lock
                          className="size-3.5"
                          aria-label={t("picker.alwaysGranted")}
                        />
                      </span>
                    </SimpleTooltip>
                  </span>
                  <span className="block text-xs leading-snug text-muted-foreground">
                    {t("caps.view.description")}
                  </span>
                </span>
              </div>
            </div>
          )}
          {extensionSections.map((g) => {
            const givable = g.permissions.filter((p) => p.reach !== "instance");
            const shownGivable = g.shown.filter((p) => p.reach !== "instance");
            const granted = givable.filter((p) =>
              extensionGranted.has(p.name),
            ).length;
            const allShownOn = shownGivable.every((p) =>
              extensionGranted.has(p.name),
            );
            return (
              <Group
                key={g.slug}
                {...groupState(g.slug)}
                label={g.name}
                icon={
                  <ExtensionIcon
                    url={g.iconUrl}
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                }
                granted={granted}
                total={givable.length}
                action={
                  !disabled &&
                  shownGivable.length > 0 && (
                    <SelectAll
                      on={allShownOn}
                      onClick={() =>
                        setExtensions(
                          shownGivable.map((p) => p.name),
                          !allShownOn,
                        )
                      }
                    />
                  )
                }
              >
                {g.shown.map((p) => {
                  const id = `perm-${p.name}`;
                  const off = extensionMuted.has(p.name);
                  if (p.reach === "instance")
                    return (
                      <div
                        key={p.name}
                        className="flex items-start gap-3 px-3 py-2.5"
                      >
                        <Checkbox
                          checked={false}
                          disabled
                          aria-label={p.label}
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm leading-tight font-medium text-balance text-muted-foreground">
                              {p.label}
                            </span>
                            <Lock
                              className="size-3.5 text-muted-foreground"
                              aria-hidden
                            />
                          </span>
                          <span className="block text-xs leading-snug text-balance text-muted-foreground">
                            {t("picker.instanceOnly")}
                          </span>
                        </span>
                      </div>
                    );
                  return (
                    <label
                      key={p.name}
                      htmlFor={id}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2.5 transition-colors",
                        disabled
                          ? "cursor-default"
                          : "cursor-pointer hover:bg-accent",
                      )}
                    >
                      <Checkbox
                        id={id}
                        checked={extensionGranted.has(p.name)}
                        disabled={disabled}
                        onCheckedChange={(v) =>
                          setExtensions([p.name], v === true)
                        }
                      />
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "text-sm leading-tight font-medium text-balance",
                            off &&
                              "text-muted-foreground line-through decoration-muted-foreground/60",
                          )}
                        >
                          {p.label}
                        </span>
                        {off && muted && (
                          <SimpleTooltip content={muted.reason}>
                            <span className="leading-none text-muted-foreground">
                              <Ban
                                className="size-3.5"
                                aria-label={t("picker.outOfReach")}
                              />
                            </span>
                          </SimpleTooltip>
                        )}
                      </span>
                    </label>
                  );
                })}
              </Group>
            );
          })}
        </div>
      )}

      {query && shownCount > 0 && (
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {t("picker.matches", { count: shownCount, query })}
        </p>
      )}
    </div>
  );
}
