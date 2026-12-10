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

import { BrandLogo, BrandMark } from "@/components/brand/brand-logo";
import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { DocsLink } from "@/components/ui/docs-link";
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
import {
  brandingProblems,
  type BrandProblem,
  type BrandTextField,
} from "@/lib/branding/fields";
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
  const say = (p: BrandProblem) => {
    const { key, ...values } = p;
    return t(`problem.${key}`, values);
  };
  const draft = useSavedDraft(branding, {
    anchor: "branding",
    problem: (value) => Object.values(brandingProblems(value)).map(say),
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
  const problems = brandingProblems(v);
  const set = <K extends keyof BrandingDraft>(
    key: K,
    value: BrandingDraft[K],
  ) => draft.set((prev) => ({ ...prev, [key]: value }));
  const changed = (key: keyof BrandingDraft) => v[key] !== draft.saved[key];
  // The field takes whatever is typed or pasted; a problem marks it and holds the save.
  const field = (key: BrandTextField, input: React.ReactElement) => (
    <div className="flex w-full flex-col sm:w-80">
      {input}
      <Collapse open={problems[key] != null}>
        <p
          id={`branding-${key}-problem`}
          className="pt-1.5 text-sm text-destructive"
        >
          {problems[key] && say(problems[key])}
        </p>
      </Collapse>
    </div>
  );
  const invalid = (key: BrandTextField) =>
    problems[key]
      ? { "aria-invalid": true, "aria-describedby": `branding-${key}-problem` }
      : {};
  const text = (key: TextField, type = "url") =>
    field(
      key,
      <Input
        id={`branding-${key}`}
        type={type}
        value={v[key]}
        onChange={(e) => set(key, e.target.value)}
        placeholder={t(`${key}.placeholder`)}
        {...invalid(key)}
      />,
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
          fallback={<InUse slot={key} draft={v} />}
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
          description={
            <>
              {t("name.description", { product: PRODUCT })}{" "}
              <DocsLink topic="branding.overview" />
            </>
          }
          control={field(
            "name",
            <Input
              id="branding-name"
              value={v.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder={PRODUCT}
              {...invalid("name")}
            />,
          )}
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
          description={
            <>
              {t("senderAddress.description")}{" "}
              <DocsLink topic="branding.email" />
            </>
          }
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
            onChange={(e) => set("emailSignature", e.target.value)}
            placeholder={t("signature.placeholder")}
            className="font-sans"
            {...invalid("emailSignature")}
          />
          <Collapse open={problems.emailSignature != null}>
            <p
              id="branding-emailSignature-problem"
              className="pt-1.5 text-sm text-destructive"
            >
              {problems.emailSignature && say(problems.emailSignature)}
            </p>
          </Collapse>
        </SettingItem>
      </SettingCard>

      <SettingCard title={PRODUCT}>
        <SettingItem
          changed={changed("poweredBy")}
          icon={Sparkles}
          title={t("poweredBy.title", { product: PRODUCT })}
          htmlFor="branding-powered-by"
          description={
            <>
              {t("poweredBy.description")} <DocsLink topic="branding.hide" />
            </>
          }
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
  value,
  tile,
  square,
  fallback,
  onChange,
}: {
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
    <div className="flex items-center gap-2">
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

export function BrandingSkeleton() {
  return (
    <div className="max-w-3xl space-y-4" aria-busy>
      <Skeleton className="h-80 rounded-xl" />
      <Skeleton className="h-56 rounded-xl" />
    </div>
  );
}
