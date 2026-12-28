"use client";

import type * as React from "react";
import { useTranslations } from "next-intl";
import { Check, Globe, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/shared/collapse";
import {
  isDestination,
  plainSentences,
  type PlainSentence,
} from "@/lib/extensions/plain";
import type { Messages } from "@/lib/i18n/catalog";
import { cn } from "@/lib/utils";

/** One line of a plain list: an icon, the sentence, and the exact names under "Show details". */
export function PlainRow({
  icon: Icon,
  sensitive = false,
  details,
  detail,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  sensitive?: boolean;
  details: boolean;
  detail?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("platform.extensions.install");
  return (
    <li className="flex items-start gap-2.5 px-3 py-2">
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          sensitive ? "text-warning" : "text-muted-foreground",
        )}
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-balance">
          {children}
          {sensitive && (
            <Badge variant="warning" className="ms-2 align-middle">
              {t("sensitive")}
            </Badge>
          )}
        </p>
        {detail && (
          <Collapse open={details}>
            <p className="pt-1 font-mono text-xs break-all text-muted-foreground">
              {detail}
            </p>
          </Collapse>
        )}
      </div>
    </li>
  );
}

export const PlainList = ({ children }: { children: React.ReactNode }) => (
  <ul className="divide-y divide-border rounded-lg border border-border">
    {children}
  </ul>
);

/** The permission rows of a manifest list, in plain sentences; destinations only, or everything else. */
export function PermissionRows({
  permissions,
  settingLabels,
  destinations,
  details,
  icon,
}: {
  permissions: readonly string[];
  settingLabels: Record<string, string>;
  destinations: boolean;
  details: boolean;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const t = useTranslations("platform.extensions");
  const picked = permissions.filter((p) => isDestination(p) === destinations);
  const text = plainText(t, settingLabels);
  return plainSentences(picked).map((s) => (
    <PlainRow
      key={`${s.key}:${s.param ?? ""}`}
      icon={
        s.sensitive ? ShieldAlert : (icon ?? (destinations ? Globe : Check))
      }
      sensitive={s.sensitive}
      details={details}
      detail={s.names.join(", ")}
    >
      {text(s)}
    </PlainRow>
  ));
}

/** Where a slot is, under `platform.extensions`: a key of the messages cannot have the slot's dot. */
export const placeKey = (slot: string) =>
  `places.${slot.replace(".", "_") as keyof Messages["platform"]["extensions"]["places"]}` as const;

/** The sentence a row of PermissionRows shows. */
export const plainText =
  (
    t: ReturnType<typeof useTranslations<"platform.extensions">>,
    settingLabels: Record<string, string>,
  ) =>
  (s: PlainSentence) =>
    t(`plain.${s.key}`, {
      host: s.param ?? "",
      setting: settingLabels[s.param ?? ""] ?? s.param ?? "",
      event: s.param ?? "",
      place: s.key === "slot" ? t(placeKey(s.param ?? "")) : "",
      name: s.param ?? "",
    });

export function DetailsToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("platform.extensions.install");
  // A link takes its parent's size on a phone: the span keeps it the size of the heading beside it.
  return (
    <span className="text-sm">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="h-auto p-0 text-sm"
        onClick={onToggle}
      >
        {t(open ? "hideDetails" : "showDetails")}
      </Button>
    </span>
  );
}
