"use client";

import * as React from "react";
import { useLocale, useMessages, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Moon, Sun, X } from "lucide-react";

import { BrandProvider } from "@/components/brand/brand-provider";
import { I18nProvider } from "@/components/i18n-provider";
import { UnsavedChangesGuard } from "@/components/apps/unsaved-changes-guard";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import {
  SegmentedTabsList,
  SegmentedTabsTrigger,
  Tabs,
} from "@/components/ui/tabs";
import { brandingProblems } from "@/lib/branding/fields";
import { gqlAction } from "@/lib/graphql-client";
import { withBrandName } from "@/lib/i18n/brand-fill";
import { PreviewPath, useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import {
  brandingChanges,
  previewBrand,
  type BrandingDraft,
  type EmailCopy,
} from "../draft";
import { EmailPreview } from "./email-preview";
import type { FieldsProps } from "./fields";
import { PhoneList } from "./phone-list";
import { PreviewWindow } from "./preview-window";
import { SignInPreview } from "./sign-in-preview";
import { SpotDots, useSpotPositions } from "./spot-dots";
import { firstProblem, type SpotId, type Surface } from "./spots";

const SAVE = /* GraphQL */ `
  mutation ($input: InstanceBrandingInput!) {
    updateInstanceBranding(input: $input) {
      name
    }
  }
`;

const SURFACES: Surface[] = ["panel", "signIn", "email"];
const PATHS: Record<Surface, string> = {
  panel: "/",
  signIn: "/login",
  email: "/",
};

export function BrandingEditor({
  branding,
  panel,
  branded,
  email,
  exitHref,
}: {
  branding: BrandingDraft;
  // The real shell and Overview, rendered on the server for this team.
  panel: React.ReactNode;
  branded: Record<string, string>;
  email: EmailCopy & { to: string };
  exitHref: string;
}) {
  const t = useTranslations("platform.branding.editor");
  const tc = useTranslations("common");
  const tb = useTranslations("shared.saveBar");
  const tp = useTranslations("common.discardPrompt");
  const tn = useTranslations("shell.nav.label");
  const ta = useTranslations("auth.login");
  const router = useRouter();
  const saved = React.useRef(branding);
  const draft = useSavedDraft(branding, {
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
  const problemCount = Object.keys(problems).length;
  const set: FieldsProps["set"] = (key, value) =>
    draft.set((prev) => ({ ...prev, [key]: value }));
  const fields: FieldsProps = { value: v, set, problems };

  const [surface, setSurface] = React.useState<Surface>("panel");
  const [active, setActive] = React.useState<SpotId | null>(null);
  const { resolvedTheme } = useTheme();
  const [theme, setTheme] = React.useState(resolvedTheme);
  const [saving, setSaving] = React.useState(false);

  // Typing stays quick: the preview follows a beat behind.
  const shown = React.useDeferredValue(v);
  const brand = previewBrand(shown);
  const locale = useLocale();
  const messages = useMessages();
  const previewMessages = React.useMemo(
    () => withBrandName(messages, branded, brand.name),
    [messages, branded, brand.name],
  );

  const stage = React.useRef<HTMLDivElement>(null);
  const [wide, setWide] = React.useState(false);
  React.useEffect(() => {
    const q = window.matchMedia("(min-width: 640px)");
    const on = () => setWide(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  const positions = useSpotPositions(stage, surface, wide);

  async function save() {
    if (saving || !draft.dirty || problemCount > 0) return;
    setSaving(true);
    const ok = await draft.save().finally(() => setSaving(false));
    if (ok) toast.success(tb("saved"));
  }
  const saveRef = React.useRef(save);
  React.useLayoutEffect(() => {
    saveRef.current = save;
  });
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      void saveRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const showProblem = () => {
    const at = firstProblem(problems);
    if (!at) return;
    setSurface(at.surface);
    setActive(wide ? at.spot : null);
  };

  const tabTitle = {
    panel: `${tn("overview")} - ${brand.name}`,
    signIn: `${ta("signIn")} - ${brand.name}`,
    email: t("inbox"),
  }[surface];

  const surfaces = (
    <Tabs
      value={surface}
      onValueChange={(s) => {
        setActive(null);
        setSurface(s as Surface);
      }}
    >
      <SegmentedTabsList aria-label={t("surface.label")} className="sm:w-72">
        {SURFACES.map((s) => (
          <SegmentedTabsTrigger key={s} value={s}>
            {t(`surface.${s}`)}
          </SegmentedTabsTrigger>
        ))}
      </SegmentedTabsList>
    </Tabs>
  );

  return (
    <div className="flex min-h-dvh flex-col sm:h-dvh">
      <UnsavedChangesGuard
        when={draft.dirty && !saving}
        onBlocked={(blocked) => blocked && setActive(null)}
      />
      <header className="grid grid-cols-[1fr_auto] items-center gap-3 px-4 py-4 sm:grid-cols-[1fr_auto_1fr] sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="icon" asChild aria-label={tc("close")}>
            <Link href={exitHref}>
              <X className="size-5" />
            </Link>
          </Button>
          <h1 className="truncate text-base font-semibold">{t("title")}</h1>
        </div>
        <div className="max-sm:hidden">{surfaces}</div>
        <div className="flex items-center justify-end gap-2">
          {problemCount > 0 && (
            <button
              type="button"
              onClick={showProblem}
              className="flex cursor-pointer items-center gap-2 text-sm font-medium whitespace-nowrap text-destructive max-lg:hidden"
            >
              <span className="size-2 rounded-full bg-destructive" />
              {tb("problems", { count: problemCount })}
            </button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t(theme === "dark" ? "themeLight" : "themeDark")}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? (
              <Sun className="size-4" />
            ) : (
              <Moon className="size-4" />
            )}
          </Button>
          <ConfirmAction
            trigger={
              <Button
                variant="outline"
                size="sm"
                disabled={!draft.dirty || saving}
              >
                {tb("discard")}
              </Button>
            }
            title={tp("title")}
            description={tp.rich("body", {
              strong: (c) => <strong>{c}</strong>,
            })}
            confirmLabel={tp("discard")}
            onConfirm={async () => {
              draft.discard();
              setActive(null);
              return { ok: true };
            }}
          />
          <Button
            size="sm"
            disabled={!draft.dirty || saving || problemCount > 0}
            onClick={() => void save()}
            aria-keyshortcuts="Meta+S Control+S"
          >
            {saving && <Spinner className="size-4" />}
            {saving ? tb("saving") : tc("save")}
          </Button>
        </div>
      </header>
      <div className="px-4 pb-4 sm:hidden">{surfaces}</div>

      <main className="flex min-h-0 flex-1 flex-col gap-4 px-4 pb-6 sm:px-6">
        <div ref={stage} className="relative min-h-0 sm:flex-1">
          <PreviewWindow
            tabTitle={tabTitle}
            icon={brand.icon}
            theme={theme}
            wide={wide}
          >
            <PreviewPath path={PATHS[surface]}>
              <I18nProvider locale={locale} messages={previewMessages}>
                <BrandProvider brand={brand}>
                  {SURFACES.map((s) => (
                    <div
                      key={s}
                      className={cn("h-full", s !== surface && "hidden")}
                    >
                      {s === "panel" && panel}
                      {s === "signIn" && <SignInPreview />}
                      {s === "email" && (
                        <EmailPreview
                          draft={shown}
                          copy={email}
                          to={email.to}
                        />
                      )}
                    </div>
                  ))}
                </BrandProvider>
              </I18nProvider>
            </PreviewPath>
          </PreviewWindow>
          {wide && (
            <div className="pointer-events-none absolute inset-0">
              <SpotDots
                theme={theme}
                surface={surface}
                positions={positions}
                active={active}
                onActive={setActive}
                fields={fields}
              />
            </div>
          )}
        </div>
        {!wide && <PhoneList surface={surface} fields={fields} />}
      </main>
    </div>
  );
}
