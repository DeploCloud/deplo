"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { CopyButton } from "@/components/shared/copy-button";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

const MASK = "••••••••••••";

const OUTER =
  "relative block h-7 min-w-0 flex-1 rounded-md ring-1 ring-inset align-middle";
const INNER = "absolute inset-0 flex items-center gap-1.5 px-2";

export function BasicAuthPasswordCell({
  id,
  username,
}: {
  id: string;
  username: string;
}) {
  const t = useTranslations("app.basicAuth.password");
  const canReveal = useAppCan("reveal_secrets");
  const [value, setValue] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const revealed = value !== null;

  async function toggle() {
    if (revealed) {
      if ((window.getSelection()?.toString().length ?? 0) > 0) return;
      setValue(null);
      return;
    }
    if (pending) return;
    setPending(true);
    const res = await gqlAction<{ revealBasicAuthPassword: string }, string>(
      `mutation($id: ID!) { revealBasicAuthPassword(id: $id) }`,
      { id },
      (d) => d.revealBasicAuthPassword,
    );
    setPending(false);
    if (res.ok) setValue(res.data ?? null);
    else toast.error(res.error);
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <CapabilityTip cap="reveal_secrets" className="min-w-0 flex-1">
        <button
          type="button"
          onClick={toggle}
          disabled={!canReveal}
          aria-pressed={revealed}
          aria-busy={pending}
          aria-label={
            revealed ? t("hide", { username }) : t("reveal", { username })
          }
          title={
            !canReveal
              ? undefined
              : revealed
                ? t("clickToHide")
                : t("clickToReveal")
          }
          className={cn(
            OUTER,
            "group cursor-pointer text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none",
            revealed
              ? "ring-border/40 hover:bg-surface"
              : "bg-surface ring-border/50 hover:bg-surface",
          )}
        >
          <span className={INNER}>
            {pending ? (
              <Loader2
                aria-hidden
                className="size-3.5 shrink-0 animate-spin text-muted-foreground"
              />
            ) : revealed ? (
              <EyeOff
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground"
              />
            ) : (
              <Eye
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground"
              />
            )}
            {revealed ? (
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/90 select-text">
                {value}
              </code>
            ) : (
              <code
                aria-hidden
                className="min-w-0 flex-1 truncate font-mono text-xs tracking-wider text-muted-foreground select-none"
              >
                {MASK}
              </code>
            )}
          </span>
        </button>
      </CapabilityTip>
      {revealed && <CopyButton value={value} className="shrink-0" />}
    </div>
  );
}
