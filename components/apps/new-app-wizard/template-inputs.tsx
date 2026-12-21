"use client";

import { useTranslations } from "next-intl";

import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import type { TemplateInput } from "@/lib/templates/schema";

export function TemplateInputs({
  inputs,
  values,
  onChange,
}: {
  inputs: TemplateInput[];
  values: Record<string, string>;
  onChange: (env: string, value: string) => void;
}) {
  const t = useTranslations("newApp.details");
  if (!inputs.length) return null;
  return (
    <section
      aria-labelledby="template-inputs"
      className="space-y-4 rounded-xl border border-border p-3"
    >
      <div>
        <h3 id="template-inputs" className="text-sm font-medium">
          {t("inputsTitle")}
        </h3>
        <p className="mt-1 text-xs text-balance text-muted-foreground">
          {t("inputsHint")}
        </p>
      </div>
      {inputs.map((input) => {
        const id = `input-${input.env}`;
        const Field = input.secret ? RevealInput : Input;
        return (
          <div key={input.env} className="space-y-2">
            <FieldLabel htmlFor={id}>{input.label}</FieldLabel>
            <Field
              id={id}
              value={values[input.env] ?? ""}
              onChange={(e) => onChange(input.env, e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-help`}
              required
            />
            <p
              id={`${id}-help`}
              className="text-xs text-balance text-muted-foreground"
            >
              {input.help}
            </p>
          </div>
        );
      })}
    </section>
  );
}
