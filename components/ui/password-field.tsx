"use client";

import * as React from "react";
import { Check, Eye, EyeOff, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { FieldLabel } from "@/components/ui/info-tip";
import type { DocsTopic } from "@/lib/docs";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { PASSWORD_MIN_LENGTH, passwordRuleStatus } from "@/lib/password-policy";
import { cn } from "@/lib/utils";

function RevealToggle({
  visible,
  onToggle,
  disabled,
  controls,
}: {
  visible: boolean;
  onToggle: () => void;
  disabled?: boolean;
  controls?: string;
}) {
  const t = useTranslations("common.password");
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={visible ? t("hide") : t("show")}
      aria-pressed={visible}
      aria-controls={controls}
      disabled={disabled}
      className="absolute inset-y-0 end-0 flex h-full w-9 items-center justify-center rounded-e-lg text-muted-foreground/80 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 max-md:w-11"
    >
      {visible ? (
        <EyeOff className="size-3.5" aria-hidden="true" />
      ) : (
        <Eye className="size-3.5" aria-hidden="true" />
      )}
    </button>
  );
}

export function RevealInput({
  className,
  visible: controlled,
  onVisibleChange,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "type"> & {
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
}) {
  const [own, setOwn] = React.useState(false);
  const visible = controlled ?? own;
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        className={cn("pe-9", className)}
      />
      <RevealToggle
        visible={visible}
        onToggle={() => {
          setOwn(!visible);
          onVisibleChange?.(!visible);
        }}
        disabled={props.disabled}
        controls={props.id}
      />
    </div>
  );
}

export function PasswordField({
  id,
  value,
  onChange,
  label,
  info,
  docs,
  name,
  autoComplete = "new-password",
  placeholder,
  required,
  disabled,
  autoFocus,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  label?: React.ReactNode;
  info?: React.ReactNode;
  docs?: DocsTopic;
  name?: string;
  autoComplete?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useTranslations("common.password");
  const generatedId = React.useId();
  const fieldId = id ?? generatedId;
  const labelled = label !== null;
  const [visible, setVisible] = React.useState(false);
  const [hintOpen, setHintOpen] = React.useState(false);

  const rules = passwordRuleStatus(value);
  const score = rules.filter((rule) => rule.met).length;
  const complete = score === rules.length;
  const open = hintOpen && value !== "";

  return (
    <div className={cn("space-y-2", className)}>
      {labelled && (
        <FieldLabel htmlFor={fieldId} info={info} docs={docs}>
          {label ?? t("label")}
        </FieldLabel>
      )}
      <Popover open={open} onOpenChange={setHintOpen}>
        <PopoverAnchor asChild>
          <div
            className="relative"
            onFocus={() => setHintOpen(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                setHintOpen(false);
            }}
          >
            <Input
              id={fieldId}
              name={name}
              type={visible ? "text" : "password"}
              className="pe-9"
              value={value}
              onChange={(e) => {
                onChange(e.target.value);
                setHintOpen(true);
              }}
              autoComplete={autoComplete}
              placeholder={placeholder ?? t("placeholder")}
              required={required}
              disabled={disabled}
              autoFocus={autoFocus}
              aria-label={labelled ? undefined : t("label")}
              aria-describedby={open ? `${fieldId}-strength` : undefined}
            />
            <RevealToggle
              visible={visible}
              onToggle={() => setVisible((v) => !v)}
              disabled={disabled}
              controls={fieldId}
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="w-[var(--radix-popover-trigger-width)] min-w-64 space-y-2 p-3"
        >
          <div
            role="progressbar"
            aria-label={t("strength")}
            aria-valuemin={0}
            aria-valuemax={rules.length}
            aria-valuenow={score}
            className="flex gap-1"
          >
            {rules.map((rule, i) => (
              <div
                key={rule.text}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors duration-500",
                  i < score ? strengthColor(score) : "bg-border",
                )}
              />
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <p
              id={`${fieldId}-strength`}
              role="status"
              aria-live="polite"
              className="text-sm font-medium"
            >
              {t(`score.${strengthLevel(score)}`)}
            </p>
            <span className="text-xs text-muted-foreground">
              {t("met", { score, total: rules.length })}
            </span>
          </div>

          {!complete && (
            <ul aria-label={t("requirements")} className="space-y-1">
              {rules.map((rule) => (
                <li key={rule.text} className="flex items-center gap-1.5">
                  {rule.met ? (
                    <Check
                      className="size-3.5 text-success"
                      aria-hidden="true"
                    />
                  ) : (
                    <X
                      className="size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={cn(
                      "text-xs transition-colors",
                      rule.met ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {t(`rules.${rule.id}`, { min: PASSWORD_MIN_LENGTH })}
                    <span className="sr-only">
                      {" - "}
                      {rule.met ? t("ruleMet") : t("ruleNotMet")}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function strengthColor(score: number): string {
  if (score <= 2) return "bg-destructive";
  if (score <= 4) return "bg-warning";
  return "bg-success";
}

function strengthLevel(score: number) {
  if (score <= 2) return "weak";
  if (score <= 4) return "almost";
  return "strong";
}
