"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { BrandLogo, BrandMark } from "@/components/brand/brand-logo";
import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  LOGO_ACCEPT_ATTR,
  LOGO_IMAGE_TYPES,
  MAX_LOGO_BYTES,
} from "@/lib/apps/logo-shared";
import { PRODUCT, showsPoweredBy } from "@/lib/branding/current";
import type { BrandProblem, BrandTextField } from "@/lib/branding/fields";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { draftState, type BrandingDraft } from "../draft";
import type { SpotId } from "./spots";

export interface FieldsProps {
  value: BrandingDraft;
  set: <K extends keyof BrandingDraft>(key: K, v: BrandingDraft[K]) => void;
  problems: Partial<Record<BrandTextField, BrandProblem>>;
}

type ImageField = "logoLight" | "logoDark" | "icon";

/** The fields one dot edits; the phone list shows the same ones. */
export function SpotFields({ spot, ...p }: FieldsProps & { spot: SpotId }) {
  switch (spot) {
    case "tab":
      return <NameIconFields {...p} />;
    case "logo":
      return <LogoFields {...p} />;
    case "links":
      return <LinksFields {...p} />;
    case "poweredBy":
      return <PoweredByField {...p} />;
    case "sender":
      return (
        <div className="space-y-4">
          <TextField {...p} field="senderName" type="text" />
          <SenderAddress {...p} />
        </div>
      );
    case "signature":
      return <SignatureField {...p} />;
  }
}

export function useProblemText() {
  const t = useTranslations("platform.branding.problem");
  return (p: BrandProblem) => {
    const { key, ...values } = p;
    return t(key, values as never);
  };
}

function Problem({
  field,
  problem,
}: {
  field: string;
  problem?: BrandProblem;
}) {
  const say = useProblemText();
  return (
    <Collapse open={problem != null}>
      <p
        id={`branding-${field}-problem`}
        className="pt-2 text-sm text-destructive"
      >
        {problem && say(problem)}
      </p>
    </Collapse>
  );
}

const invalid = (field: string, problem?: BrandProblem) =>
  problem
    ? { "aria-invalid": true, "aria-describedby": `branding-${field}-problem` }
    : {};

// The field takes whatever is typed or pasted; a problem marks it and holds the save.
function TextField({
  value,
  set,
  problems,
  field,
  type = "url",
  hint,
}: FieldsProps & {
  field: Exclude<BrandTextField, "emailSignature">;
  type?: string;
  hint?: string;
}) {
  const t = useTranslations("platform.branding");
  const placeholder = field === "name" ? PRODUCT : t(`${field}.placeholder`);
  return (
    <div>
      <div className="space-y-2">
        <Label htmlFor={`branding-${field}`}>{t(`${field}.title`)}</Label>
        <Input
          id={`branding-${field}`}
          type={type}
          value={value[field]}
          onChange={(e) => set(field, e.target.value)}
          placeholder={placeholder}
          {...invalid(field, problems[field])}
        />
      </div>
      <Problem field={field} problem={problems[field]} />
      {hint && (
        <p className="pt-2 text-sm text-balance text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

function SignatureField({ value, set, problems }: FieldsProps) {
  const t = useTranslations("platform.branding");
  return (
    <div>
      <Textarea
        id="branding-emailSignature"
        aria-label={t("signature.title")}
        value={value.emailSignature}
        onChange={(e) => set("emailSignature", e.target.value)}
        placeholder={t("signature.placeholder")}
        className="font-sans"
        {...invalid("emailSignature", problems.emailSignature)}
      />
      <Problem field="emailSignature" problem={problems.emailSignature} />
      <p className="pt-2 text-sm text-balance text-muted-foreground">
        {t("signature.description")}
      </p>
    </div>
  );
}

function SenderAddress(p: FieldsProps) {
  const t = useTranslations("platform.branding");
  return (
    <TextField
      {...p}
      field="senderAddress"
      type="email"
      hint={t("senderAddress.description")}
    />
  );
}

function NameIconFields(p: FieldsProps) {
  const t = useTranslations("platform.branding");
  return (
    <div className="space-y-4">
      <TextField
        {...p}
        field="name"
        type="text"
        hint={t("name.description", { product: PRODUCT })}
      />
      <div className="space-y-2">
        <p className="text-sm leading-none font-medium">{t("icon.title")}</p>
        <ImageSlot {...p} slot="icon" />
        <p className="text-sm text-balance text-muted-foreground">
          {t("icon.description")}
        </p>
      </div>
    </div>
  );
}

function LinksFields(p: FieldsProps) {
  const t = useTranslations("platform.branding");
  return (
    <div className="space-y-4">
      <TextField {...p} field="supportUrl" />
      <TextField {...p} field="privacyUrl" />
      <TextField {...p} field="termsUrl" />
      <SwitchRow
        id="branding-docs-links"
        label={t("docsLinks.title")}
        hint={t("docsLinks.description", { product: PRODUCT })}
        checked={p.value.docsLinks}
        onChange={(on) => p.set("docsLinks", on)}
      />
    </div>
  );
}

function PoweredByField({ value, set }: FieldsProps) {
  const t = useTranslations("platform.branding");
  const te = useTranslations("platform.branding.editor");
  // On, but nothing of the brand's own to stand beside yet.
  const waits = value.poweredBy && !showsPoweredBy(draftState(value));
  return (
    <SwitchRow
      id="branding-powered-by"
      label={t("poweredBy.title", { product: PRODUCT })}
      hint={waits ? te("poweredByWaits") : t("poweredBy.description")}
      checked={value.poweredBy}
      onChange={(on) => set("poweredBy", on)}
    />
  );
}

function LogoFields(p: FieldsProps) {
  const te = useTranslations("platform.branding.editor");
  const [open, setOpen] = React.useState(Boolean(p.value.logoDark));
  const dark = open || Boolean(p.value.logoDark);
  return (
    <div>
      <div className="space-y-4">
        <ImageSlot {...p} slot="logoLight" />
        <SwitchRow
          id="branding-dark-logo"
          label={te("darkLogo")}
          checked={dark}
          onChange={(on) => {
            setOpen(on);
            if (!on) p.set("logoDark", null);
          }}
        />
      </div>
      <Collapse open={dark}>
        <div className="space-y-2 pt-4">
          <ImageSlot {...p} slot="logoDark" />
          <p className="text-sm text-balance text-muted-foreground">
            {te("darkLogoHint")}
          </p>
        </div>
      </Collapse>
    </div>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor={id} className="leading-snug">
          {label}
        </Label>
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      </div>
      {hint && (
        <p className="pe-14 text-sm text-balance text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

function ImageSlot({ value, set, slot }: FieldsProps & { slot: ImageField }) {
  const tile =
    slot === "logoDark"
      ? "bg-black"
      : slot === "icon"
        ? "bg-muted"
        : "bg-white";
  return (
    <ImagePicker
      id={`branding-${slot}`}
      value={value[slot]}
      tile={tile}
      square={slot === "icon"}
      fallback={<InUse slot={slot} draft={value} />}
      onChange={(next) => set(slot, next)}
    />
  );
}

// What the slot shows while nothing is uploaded: the same fallback the sidebar and login use.
function InUse({ slot, draft }: { slot: ImageField; draft: BrandingDraft }) {
  const brand = {
    name: draft.name.trim() || PRODUCT,
    logoLight: null,
    logoDark: null,
    icon: null,
  };
  if (slot === "icon") return <BrandMark brand={brand} size={24} />;
  const other = slot === "logoLight" ? draft.logoDark : draft.logoLight;
  if (other)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={other}
        alt=""
        className="max-h-full max-w-full object-contain p-1"
      />
    );
  return (
    <BrandLogo
      brand={brand}
      className={cn(
        "max-w-full px-2 text-sm",
        slot === "logoDark" ? "text-white" : "text-black",
      )}
    />
  );
}

function ImagePicker({
  id,
  value,
  tile,
  square,
  fallback,
  onChange,
}: {
  id: string;
  value: string | null;
  tile: string;
  square: boolean;
  fallback: React.ReactNode;
  onChange: (next: string | null) => void;
}) {
  const t = useTranslations("platform.branding");
  const tu = useTranslations("appSettings.general");
  const f = useFormats();
  const input = React.useRef<HTMLInputElement>(null);

  function pick(file: File) {
    if (!(LOGO_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      toast.error(tu("unsupported"));
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(tu("tooLarge", { size: f.bytes(MAX_LOGO_BYTES) }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onChange(reader.result);
      else toast.error(tu("unreadable"));
    };
    reader.onerror = () => toast.error(tu("unreadable"));
    reader.readAsDataURL(file);
  }

  return (
    <div id={id} className="flex items-center gap-2">
      <span
        className={cn(
          "grid h-10 shrink-0 place-items-center overflow-hidden rounded-md border border-border",
          square ? "w-10" : "w-28",
          tile,
        )}
      >
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={value}
            alt=""
            className="max-h-full max-w-full object-contain p-1"
          />
        ) : (
          fallback
        )}
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => input.current?.click()}
      >
        {value ? t("replace") : t("upload")}
      </Button>
      {value && (
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
          {t("remove")}
        </Button>
      )}
      <input
        ref={input}
        type="file"
        accept={LOGO_ACCEPT_ATTR}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) pick(file);
          e.target.value = "";
        }}
      />
    </div>
  );
}
