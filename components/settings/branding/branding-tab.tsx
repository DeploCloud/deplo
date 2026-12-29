"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Trash2, Upload } from "lucide-react";

import { BrandLogo, BrandMark } from "@/components/brand/brand-logo";
import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/info-tip";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ChangedDot,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import {
  LOGO_ACCEPT_ATTR,
  LOGO_IMAGE_TYPES,
  MAX_LOGO_BYTES,
} from "@/lib/apps/logo-shared";
import { PRODUCT } from "@/lib/branding/current";
import type { DocsTopic } from "@/lib/docs";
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
type InputField = Exclude<BrandTextField, "emailSignature">;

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
  const invalid = (key: BrandTextField) =>
    problems[key]
      ? { "aria-invalid": true, "aria-describedby": `branding-${key}-problem` }
      : {};
  const input = (key: InputField, placeholder: string, type = "url") => (
    <Input
      id={`branding-${key}`}
      type={type}
      value={v[key]}
      onChange={(e) => set(key, e.target.value)}
      placeholder={placeholder}
      {...invalid(key)}
    />
  );
  // The field takes whatever is typed or pasted; a problem marks it and holds the save.
  const field = (
    key: BrandTextField,
    title: string,
    control: React.ReactElement,
    help?: { info: string; docs: DocsTopic },
  ) => (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <FieldLabel htmlFor={`branding-${key}`} {...help}>
          {title}
        </FieldLabel>
        <ChangedDot show={changed(key)} />
      </div>
      {control}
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
  const image = (key: ImageField, tile: string) => (
    <ImagePicker
      id={`branding-${key}`}
      title={t(`${key}.title`)}
      info={t(`${key}.description`)}
      changed={changed(key)}
      value={v[key]}
      tile={tile}
      fallback={<InUse slot={key} draft={v} />}
      onChange={(next) => set(key, next)}
    />
  );
  const toggle = (
    key: "poweredBy" | "docsLinks",
    title: string,
    help: { info: string; docs?: DocsTopic },
  ) => (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <FieldLabel htmlFor={`branding-${key}`} {...help}>
          {title}
        </FieldLabel>
        <ChangedDot show={changed(key)} />
      </div>
      <Switch
        id={`branding-${key}`}
        checked={v[key]}
        onCheckedChange={(on) => set(key, on)}
      />
    </div>
  );

  return (
    <div id="branding" className="scroll-mt-20 space-y-8">
      <div className={IMAGES}>
        {image("logoLight", "bg-white")}
        {image("logoDark", "bg-black")}
        {image("icon", "bg-muted")}
      </div>

      <div className={FIELDS}>
        <Section title={t("identity")}>
          {field("name", t("name.title"), input("name", PRODUCT, "text"), {
            info: t("name.description", { product: PRODUCT }),
            docs: "branding.overview",
          })}
          <div className="space-y-1">
            {toggle("poweredBy", t("poweredBy.title", { product: PRODUCT }), {
              info: t("poweredBy.description"),
              docs: "branding.hide",
            })}
            {toggle("docsLinks", t("docsLinks.title"), {
              info: t("docsLinks.description", { product: PRODUCT }),
            })}
          </div>
        </Section>

        <Section title={t("links")}>
          {(["supportUrl", "privacyUrl", "termsUrl"] as const).map((key) => (
            <React.Fragment key={key}>
              {field(
                key,
                t(`${key}.title`),
                input(key, t(`${key}.placeholder`)),
              )}
            </React.Fragment>
          ))}
        </Section>

        <Section title={t("email")}>
          {field(
            "senderName",
            t("senderName.title"),
            // Empty sends under the instance's name.
            input("senderName", v.name.trim() || PRODUCT, "text"),
          )}
          {field(
            "senderAddress",
            t("senderAddress.title"),
            input("senderAddress", t("senderAddress.placeholder"), "email"),
            { info: t("senderAddress.description"), docs: "branding.email" },
          )}
          {field(
            "emailSignature",
            t("signature.title"),
            <Textarea
              id="branding-emailSignature"
              value={v.emailSignature}
              onChange={(e) => set("emailSignature", e.target.value)}
              placeholder={t("signature.placeholder")}
              className="font-sans"
              {...invalid("emailSignature")}
            />,
          )}
        </Section>
      </div>
    </div>
  );
}

const IMAGES =
  "grid gap-5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_14rem]";
const FIELDS =
  "grid gap-10 border-t border-border pt-7 md:grid-cols-2 xl:grid-cols-3";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-4">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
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
  if (slot === "icon") return <BrandMark brand={brand} size={72} />;
  const other = slot === "logoLight" ? draft.logoDark : draft.logoLight;
  if (other)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={other}
        alt=""
        draggable={false}
        className="max-h-full max-w-full object-contain"
      />
    );
  return (
    <BrandLogo
      brand={brand}
      className={cn(
        "max-w-full text-[2.5rem]",
        slot === "logoDark" ? "text-white" : "text-black",
      )}
    />
  );
}

function ImagePicker({
  id,
  title,
  info,
  changed,
  value,
  tile,
  fallback,
  onChange,
}: {
  id: string;
  title: string;
  info: string;
  changed: boolean;
  value: string | null;
  tile: string;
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
    <div
      id={id}
      role="group"
      aria-label={title}
      className="min-w-0 scroll-mt-20 space-y-2.5"
    >
      <div
        className={cn(
          "flex h-52 items-center justify-center overflow-hidden rounded-xl border border-border p-8",
          tile,
        )}
      >
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={value}
            alt=""
            draggable={false}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          fallback
        )}
      </div>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FieldLabel info={info}>{title}</FieldLabel>
          <ChangedDot show={changed} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {value && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("remove")}
              onClick={() => onChange(null)}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => input.current?.click()}
          >
            {!value && <Upload className="size-4" />}
            {value ? t("replace") : t("upload")}
          </Button>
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
      </div>
    </div>
  );
}

export function BrandingSkeleton() {
  return (
    <div className="space-y-8" aria-busy>
      <div className={IMAGES}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-2.5">
            <Skeleton className="h-52 rounded-xl" />
            <Skeleton className="h-8 rounded-lg" />
          </div>
        ))}
      </div>
      <div className={FIELDS}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-64 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
