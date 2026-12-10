"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  BookOpen,
  Image as ImageIcon,
  Link2,
  Mail,
  Sparkles,
  Type,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import {
  LOGO_ACCEPT_ATTR,
  LOGO_IMAGE_TYPES,
  MAX_LOGO_BYTES,
} from "@/lib/apps/logo-shared";
import { PRODUCT } from "@/lib/branding/current";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";

export interface BrandingDraft {
  name: string;
  logoLight: string | null;
  logoDark: string | null;
  icon: string | null;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  senderName: string;
  senderAddress: string;
  emailSignature: string;
  poweredBy: boolean;
  docsLinks: boolean;
}

/** The fields that changed since the last save: only those go to the server. */
export function brandingChanges(
  saved: BrandingDraft,
  next: BrandingDraft,
): Partial<BrandingDraft> {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([k, v]) => v !== saved[k as keyof BrandingDraft],
    ),
  );
}

const SAVE = /* GraphQL */ `
  mutation ($input: InstanceBrandingInput!) {
    updateInstanceBranding(input: $input) {
      name
    }
  }
`;

type ImageField = "logoLight" | "logoDark" | "icon";
type TextField =
  "supportUrl" | "privacyUrl" | "termsUrl" | "senderName" | "senderAddress";

export function BrandingTab({ branding }: { branding: BrandingDraft }) {
  const t = useTranslations("platform.branding");
  const router = useRouter();
  const saved = React.useRef(branding);
  const draft = useSavedDraft(branding, {
    anchor: "branding",
    save: async (value) => {
      const res = await gqlAction(SAVE, {
        input: brandingChanges(saved.current, value),
      });
      if (res.ok) router.refresh();
      return res;
    },
  });
  React.useEffect(() => {
    saved.current = draft.saved;
  });
  const v = draft.value;
  const set = <K extends keyof BrandingDraft>(
    key: K,
    value: BrandingDraft[K],
  ) => draft.set((prev) => ({ ...prev, [key]: value }));
  const changed = (key: keyof BrandingDraft) => v[key] !== draft.saved[key];
  const text = (key: TextField, type = "url") => (
    <Input
      id={`branding-${key}`}
      type={type}
      value={v[key]}
      onChange={(e) => set(key, e.target.value)}
      placeholder={t(`${key}.placeholder`)}
      className="sm:w-80"
    />
  );
  const image = (key: ImageField, tile: string) => (
    <SettingItem
      id={`branding-${key}`}
      changed={changed(key)}
      icon={ImageIcon}
      title={t(`${key}.title`)}
      description={t(`${key}.description`)}
      control={
        <ImagePicker
          value={v[key]}
          tile={tile}
          square={key === "icon"}
          onChange={(next) => set(key, next)}
        />
      }
    />
  );

  return (
    <div id="branding" className="max-w-3xl scroll-mt-20 space-y-4">
      <SettingCard title={t("identity")}>
        <SettingItem
          changed={changed("name")}
          icon={Type}
          title={t("name.title")}
          htmlFor="branding-name"
          description={t("name.description", { product: PRODUCT })}
          control={
            <Input
              id="branding-name"
              value={v.name}
              maxLength={40}
              onChange={(e) => set("name", e.target.value)}
              placeholder={PRODUCT}
              className="sm:w-80"
            />
          }
        />
        {image("logoLight", "bg-white")}
        {image("logoDark", "bg-black")}
        {image("icon", "bg-muted")}
      </SettingCard>

      <SettingCard title={t("links")}>
        {(["supportUrl", "privacyUrl", "termsUrl"] as const).map((key) => (
          <SettingItem
            key={key}
            changed={changed(key)}
            icon={Link2}
            title={t(`${key}.title`)}
            htmlFor={`branding-${key}`}
            description={t(`${key}.description`)}
            control={text(key)}
          />
        ))}
      </SettingCard>

      <SettingCard title={t("email")}>
        <SettingItem
          changed={changed("senderName")}
          icon={Mail}
          title={t("senderName.title")}
          htmlFor="branding-senderName"
          description={t("senderName.description")}
          control={text("senderName", "text")}
        />
        <SettingItem
          changed={changed("senderAddress")}
          icon={Mail}
          title={t("senderAddress.title")}
          htmlFor="branding-senderAddress"
          description={t("senderAddress.description")}
          control={text("senderAddress", "email")}
        />
        <SettingItem
          changed={changed("emailSignature")}
          icon={Mail}
          title={t("signature.title")}
          htmlFor="branding-signature"
          description={t("signature.description")}
        >
          <Textarea
            id="branding-signature"
            value={v.emailSignature}
            maxLength={1000}
            onChange={(e) => set("emailSignature", e.target.value)}
            placeholder={t("signature.placeholder")}
            className="font-sans"
          />
        </SettingItem>
      </SettingCard>

      <SettingCard title={PRODUCT}>
        <SettingItem
          changed={changed("poweredBy")}
          icon={Sparkles}
          title={t("poweredBy.title", { product: PRODUCT })}
          htmlFor="branding-powered-by"
          description={t("poweredBy.description")}
          control={
            <Switch
              id="branding-powered-by"
              checked={v.poweredBy}
              onCheckedChange={(on) => set("poweredBy", on)}
            />
          }
        />
        <SettingItem
          changed={changed("docsLinks")}
          icon={BookOpen}
          title={t("docsLinks.title")}
          htmlFor="branding-docs-links"
          description={t("docsLinks.description", { product: PRODUCT })}
          control={
            <Switch
              id="branding-docs-links"
              checked={v.docsLinks}
              onCheckedChange={(on) => set("docsLinks", on)}
            />
          }
        />
      </SettingCard>
    </div>
  );
}

function ImagePicker({
  value,
  tile,
  square,
  onChange,
}: {
  value: string | null;
  tile: string;
  square: boolean;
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
    <div className="flex items-center gap-2">
      <span
        className={cn(
          "grid h-10 shrink-0 place-items-center overflow-hidden rounded-md border border-border",
          square ? "w-10" : "w-28",
          tile,
        )}
      >
        {value && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={value}
            alt=""
            className="max-h-full max-w-full object-contain p-1"
          />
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

export function BrandingSkeleton() {
  return (
    <div className="max-w-3xl space-y-4" aria-busy>
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-56 rounded-xl" />
    </div>
  );
}
