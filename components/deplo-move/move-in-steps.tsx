"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { StepShell } from "@/components/settings/migrations/step-shell";
import { MovePreview } from "./move-preview";
import type { MoveIn } from "./use-move-in";

export function MoveConnectStep({
  move,
  onBack,
  onConnected,
}: {
  move: MoveIn;
  onBack: () => void;
  onConnected: () => void;
}) {
  const t = useTranslations("move.connect");
  const tc = useTranslations("common");
  return (
    <StepShell hero title={t("title")} lead={t("lead")} docs="deplo.move">
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await move.connect()) onConnected();
        }}
      >
        <div className="grid gap-2">
          <FieldLabel htmlFor="move-url" info={t("addressInfo")}>
            {t("address")}
          </FieldLabel>
          <Input
            id="move-url"
            value={move.url}
            onChange={(e) => move.setUrl(e.target.value)}
            placeholder="https://deplo.acme.com"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="grid gap-2">
          <FieldLabel htmlFor="move-code" info={t("codeInfo")}>
            {t("code")}
          </FieldLabel>
          <Input
            id="move-code"
            type="password"
            value={move.code}
            onChange={(e) => move.setCode(e.target.value)}
            placeholder="dmove_…"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </div>
        <div className="flex justify-between">
          <Button type="button" variant="outline" onClick={onBack}>
            {tc("back")}
          </Button>
          <Button type="submit" disabled={move.connecting || !move.filled}>
            {move.connecting && <Loader2 className="size-4 animate-spin" />}
            {t("connect")}
          </Button>
        </div>
      </form>
    </StepShell>
  );
}

export function MoveReviewStep({
  move,
  onBack,
}: {
  move: MoveIn;
  onBack: () => void;
}) {
  const t = useTranslations("move.review");
  if (!move.preview) return null;
  return (
    <StepShell
      hero
      title={t("title")}
      lead={t.rich("lead", { strong: (c) => <strong>{c}</strong> })}
      docs="deplo.move"
    >
      <MovePreview
        preview={move.preview}
        map={move.map}
        onTarget={move.setTarget}
        checking={move.connecting}
        onCheckAgain={() => void move.connect()}
        onStart={move.start}
        onBack={onBack}
      />
    </StepShell>
  );
}
