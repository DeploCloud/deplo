"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Textarea } from "@/components/ui/textarea";
import { FieldLabel } from "@/components/ui/info-tip";
import { SecretRow } from "@/components/env/secret-row";
import { SharedWithChips } from "@/components/env/shared-with-chips";
import { NoteField } from "@/components/env/note-field";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { cleanNote, KEY_RE } from "@/lib/env-file";
import type { SharedVarDTO } from "@/lib/data/shared-vars/team-view";
import { Spinner } from "@/components/ui/spinner";

export function SharedVarEditDialog({
  open,
  onOpenChange,
  editing,
  onChangeSharing,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: SharedVarDTO;
  onChangeSharing?: () => void;
}) {
  const t = useTranslations("env");
  const tc = useTranslations("common");
  const [key, setKey] = React.useState(editing.key);
  const [value, setValue] = React.useState(editing.value);
  const [secret, setSecret] = React.useState(editing.type === "secret");
  const [note, setNote] = React.useState(editing.note ?? "");
  const [pending, startTransition] = React.useTransition();
  const router = useRouter();

  // A secret keeps its name and value: only its note can change.
  const noteOnly = editing.type === "secret";
  const trimmedKey = key.trim();
  const keyValid = KEY_RE.test(trimmedKey);
  const varChanged =
    !noteOnly &&
    (trimmedKey !== editing.key ||
      value !== editing.value ||
      secret !== (editing.type === "secret"));
  const noteChanged = cleanNote(note) !== (editing.note ?? null);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    onOpenChange(false);
    startTransition(async () => {
      // A note on its own goes through setSharedVarNote, which leaves "Updated by" and pending changes alone.
      const res = varChanged
        ? await gqlAction<{ saveSharedVar: { id: string } }>(
            `mutation($input: SaveSharedVarInput!) { saveSharedVar(input: $input) { id } }`,
            {
              input: {
                id: editing.id,
                key: trimmedKey,
                value,
                type: secret ? "secret" : "plain",
                teamWide: editing.teamWide,
                environmentIds: editing.environmentIds,
                projectIds: editing.projectIds,
                // `appIds` is deliberately absent: an edit must never widen who the variable reaches.
                ...(noteChanged && { note: cleanNote(note) ?? "" }),
              },
            },
          )
        : noteChanged
          ? await gqlAction(
              `mutation($id: ID!, $note: String) { setSharedVarNote(id: $id, note: $note) }`,
              { id: editing.id, note: cleanNote(note) },
            )
          : null;
      if (!res) {
        router.refresh();
        return;
      }
      if (res.ok) {
        toast.success(
          varChanged ? t("fields.sharedUpdated") : t("fields.noteSaved"),
        );
      } else {
        onOpenChange(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {noteOnly ? t("fields.editNote") : t("fields.editShared")}
          </DialogTitle>
          <DialogDescription>
            {noteOnly
              ? t.rich("fields.noteOnlyDescription", {
                  key: editing.key,
                  strong: (c) => <strong>{c}</strong>,
                })
              : t("editShared.description")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="grid gap-4" scroll={false}>
            <div className="space-y-4">
              {!noteOnly && (
                <>
                  <div className="space-y-2">
                    <FieldLabel
                      info={t("editShared.keyInfo")}
                      docs="env.shared"
                    >
                      {t("fields.key")}
                    </FieldLabel>
                    <Input
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      spellCheck={false}
                      aria-invalid={trimmedKey !== "" && !keyValid}
                      className={cn(
                        "font-mono text-sm",
                        trimmedKey !== "" &&
                          !keyValid &&
                          "border-destructive text-destructive focus-visible:ring-destructive",
                      )}
                    />
                    {trimmedKey !== "" && !keyValid && (
                      <p className="text-xs text-destructive">
                        {t("fields.invalidName")}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <FieldLabel
                      info={
                        editing.masked
                          ? t("editShared.valueInfoMasked")
                          : t("editShared.valueInfo")
                      }
                      docs="env.types"
                    >
                      {t("fields.value")}
                    </FieldLabel>
                    <Textarea
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      placeholder={t("fields.newValue")}
                      rows={3}
                      autoFocus
                    />
                  </div>
                  <SecretRow secret={secret} onChange={setSecret} />
                </>
              )}
              <NoteField value={note} onChange={setNote} autoFocus={noteOnly} />

              <div className="space-y-2 rounded-xl border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {t("fields.sharedWith")}
                  </p>
                  {onChangeSharing && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={onChangeSharing}
                      disabled={pending}
                    >
                      <Share2 className="size-4" />
                      {t("fields.changeSharing")}
                    </Button>
                  )}
                </div>
                <SharedWithChips v={editing} limit={Number.POSITIVE_INFINITY} />
              </div>
            </div>
          </AnimatedHeight>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending || !keyValid}>
              {pending && <Spinner className="size-4" />}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
