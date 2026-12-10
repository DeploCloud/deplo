"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  AppWindow,
  ChevronDown,
  Image as ImageIcon,
  Link2,
  Mail,
  PenLine,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

import { Collapse } from "@/components/shared/collapse";
import { draftState } from "../draft";
import { cn } from "@/lib/utils";
import type { FieldsProps } from "./fields";
import { useProblemText } from "./fields";
import { SpotCard, useSpotTitle } from "./spot-dots";
import { SPOTS, SPOT_FIELDS, type SpotId, type Surface } from "./spots";

const ICONS: Record<SpotId, LucideIcon> = {
  tab: AppWindow,
  logo: ImageIcon,
  links: Link2,
  poweredBy: Sparkles,
  sender: Mail,
  signature: PenLine,
};

/** Below sm the preview has no dots: the same fields sit in a list under it. */
export function PhoneList({
  surface,
  fields,
}: {
  surface: Surface;
  fields: FieldsProps;
}) {
  const t = useTranslations("platform.branding.editor");
  const title = useSpotTitle();
  const say = useProblemText();
  const [open, setOpen] = React.useState<SpotId | null>(null);
  const v = fields.value;

  const summary = (id: SpotId): string => {
    const problem = SPOT_FIELDS[id]
      .map((k) => fields.problems[k as keyof typeof fields.problems])
      .find(Boolean);
    if (problem) return say(problem);
    switch (id) {
      case "tab":
        return draftState(v).name;
      case "logo":
        return t(
          v.logoLight || v.logoDark ? "summary.custom" : "summary.default",
        );
      case "links":
        return t("summary.links", {
          count: [v.supportUrl, v.privacyUrl, v.termsUrl].filter((u) =>
            u.trim(),
          ).length,
        });
      case "poweredBy":
        return t(v.poweredBy ? "summary.on" : "summary.off");
      case "sender":
        return v.senderAddress.trim() || t("noAddress");
      case "signature":
        return v.emailSignature.trim().split("\n")[0] || t("summary.none");
    }
  };

  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {SPOTS[surface].map(({ id }) => {
        const Icon = ICONS[id];
        const expanded = open === id;
        const bad = SPOT_FIELDS[id].some((k) => k in fields.problems);
        return (
          <div key={id}>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : id)}
              className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-3 text-start"
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{title(id)}</span>
                <span
                  className={cn(
                    "block truncate text-sm",
                    bad ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {summary(id)}
                </span>
              </span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform",
                  expanded && "rotate-180",
                )}
              />
            </button>
            <Collapse open={expanded}>
              <div className="px-4 pb-4">
                <SpotCard id={id} fields={fields} heading={false} />
              </div>
            </Collapse>
          </div>
        );
      })}
    </div>
  );
}
