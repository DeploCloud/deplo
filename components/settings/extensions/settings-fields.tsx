"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RevealInput } from "@/components/ui/password-field";
import type {
  ExtensionSetting,
  SettingChange,
} from "@/lib/data/extensions/settings";

/** What was typed so far, by setting name; `value` null removes a saved secret. */
export type SettingsDraft = Record<
  string,
  { value?: string | null; allowPrivate?: boolean }
>;

const valueOf = (s: ExtensionSetting, d: SettingsDraft) =>
  d[s.name]?.value === undefined ? (s.value ?? "") : (d[s.name].value ?? "");
const privateOf = (s: ExtensionSetting, d: SettingsDraft) =>
  d[s.name]?.allowPrivate ?? s.allowPrivate;
// A saved secret left alone is still there, though its box is empty.
const keepsSecret = (s: ExtensionSetting, d: SettingsDraft) =>
  s.type === "secret" && s.set && d[s.name]?.value === undefined;

/** The required settings still empty. */
export const missingSettings = (
  settings: readonly ExtensionSetting[],
  draft: SettingsDraft = {},
) =>
  settings.filter(
    (s) => s.required && !keepsSecret(s, draft) && !valueOf(s, draft).trim(),
  );

/** What a save sends: only the settings that changed. */
export const settingChanges = (
  settings: readonly ExtensionSetting[],
  draft: SettingsDraft,
): SettingChange[] =>
  settings
    .filter(
      (s) =>
        !keepsSecret(s, draft) &&
        (s.type === "secret"
          ? s.set || valueOf(s, draft) !== ""
          : valueOf(s, draft) !== (s.value ?? "") ||
            privateOf(s, draft) !== s.allowPrivate),
    )
    .map((s) => ({
      name: s.name,
      value: valueOf(s, draft),
      allowPrivate: s.destination && privateOf(s, draft),
    }));

/** One field per setting the manifest asks for; a saved secret never comes back, only that it is there. */
export function SettingsFields({
  settings,
  draft,
  onChange,
}: {
  settings: readonly ExtensionSetting[];
  draft: SettingsDraft;
  onChange: (draft: SettingsDraft) => void;
}) {
  const t = useTranslations("platform.extensions.settings");
  const id = React.useId();
  return settings.map((s) => {
    const fieldId = `${id}-${s.name}`;
    const patch = (p: SettingsDraft[string]) =>
      onChange({ ...draft, [s.name]: { ...draft[s.name], ...p } });
    const removed = draft[s.name]?.value === null;
    const field = {
      id: fieldId,
      value: valueOf(s, draft),
      onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
        // An emptied secret goes back to "keep the saved one": Remove is what clears it.
        patch({
          value:
            s.type === "secret" && s.set && !e.target.value
              ? undefined
              : e.target.value,
        }),
      autoComplete: "off",
      spellCheck: false,
      required: s.required && !keepsSecret(s, draft),
    };
    return (
      <div key={s.name} className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <FieldLabel htmlFor={fieldId}>
            {s.label}
            {!s.required && (
              <span className="ms-1 text-muted-foreground">
                {t("optional")}
              </span>
            )}
          </FieldLabel>
          {s.type === "secret" && s.set && !s.required && (
            <span className="text-sm">
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-sm"
                onClick={() => patch({ value: removed ? undefined : null })}
              >
                {t(removed ? "keep" : "remove")}
              </Button>
            </span>
          )}
        </div>
        {s.type === "secret" ? (
          <RevealInput
            {...field}
            placeholder={s.set ? t(removed ? "removed" : "stored") : undefined}
          />
        ) : (
          <Input
            {...field}
            type={s.type === "url" ? "url" : "text"}
            placeholder={s.type === "url" ? "https://" : undefined}
          />
        )}
        {s.destination && (
          <Collapse open={valueOf(s, draft) !== ""}>
            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                id={`${fieldId}-private`}
                checked={privateOf(s, draft)}
                onCheckedChange={(v) => patch({ allowPrivate: v === true })}
              />
              <Label
                htmlFor={`${fieldId}-private`}
                className="text-sm text-muted-foreground"
              >
                {t("allowPrivate")}
              </Label>
              <InfoTip content={t("allowPrivateInfo")} />
            </div>
          </Collapse>
        )}
      </div>
    );
  });
}
