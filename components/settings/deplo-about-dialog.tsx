"use client";

import * as React from "react";
import { Code, Crown, Download, ExternalLink, Scale } from "lucide-react";
import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { DeploLogo } from "@/components/logo";
import { LogoGlow } from "@/components/motion/logo-glow";
import { EASE_SHEET } from "@/components/motion/presets";
import { EmptyState } from "@/components/shared/empty-state";
import {
  LicensesPanel,
  LicensesPanelSkeleton,
  type Notice,
} from "@/components/settings/licenses-panel";
import { useSecretClicks } from "@/components/settings/use-secret-clicks";
import {
  InstanceOwnerCard,
  type InstanceOwner,
} from "@/components/settings/instance-owner-card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { gqlAction } from "@/lib/graphql-client";
import { GITHUB_URL } from "@/lib/links";
import { useRouter, useSearchParams } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { DEPLO_COMMIT, DEPLO_DEV_BUILD, DEPLO_VERSION } from "@/lib/version";
import { LicensesFailedArt } from "@/components/art/settings";

/** A developer-mode build is named by its commit alone. */
export function shownVersion(version: string): string {
  return DEPLO_DEV_BUILD ? `dev ${DEPLO_COMMIT.slice(0, 7)}` : `v${version}`;
}

const CLICKS_TO_ENABLE = 10;

// Ten clicks on the version turn developer mode on; it needs Canary releases on first.
function useDeveloperModeClicks(state?: { canary: boolean; enabled: boolean }) {
  const t = useTranslations("platform.about");
  const router = useRouter();
  return useSecretClicks(CLICKS_TO_ENABLE, async () => {
    if (!state?.canary || state.enabled) return;
    const res = await gqlAction(/* GraphQL */ `
      mutation EnableDeveloperMode {
        setDeveloperMode(enabled: true) {
          enabled
        }
      }
    `);
    if (!res.ok) return void toast.error(res.error);
    toast.success(t("developerMode"));
    router.refresh();
  });
}

// Written next to the build by scripts/third-party-notices.mjs; a build without it lists nothing.
async function loadNotices(): Promise<Notice[]> {
  const res = await fetch("/third-party-notices.json");
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export type AboutFacts = {
  /** Null while the machine Deplo runs on is not a server here. */
  host: string | null;
  agent: string;
  /** Chosen by the installer, never changed afterwards. */
  profile: "standard" | "hosting";
  owner: InstanceOwner;
};

export function DeploAboutDialog({
  open,
  onOpenChange,
  developerMode,
  facts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  developerMode?: { canary: boolean; enabled: boolean };
  facts?: AboutFacts;
}) {
  const t = useTranslations("platform.about");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        selfManaged
        aria-describedby={undefined}
        className="max-h-[85vh] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">
          {t("title", { product: PRODUCT })}
        </DialogTitle>
        <div className="@container min-h-0 overflow-x-hidden overflow-y-auto">
          <Hero developerMode={developerMode} />
          <div className="relative px-5 sm:px-6">
            <Facts facts={facts} />
            <Sections facts={facts} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const PRODUCT = "Deplo";

// The onboarding's light at this size: its own box, then the same light fading on behind the facts.
const GLOW = 34.4;
const FADE = 34;
const GLOW_MASK = `linear-gradient(to bottom, transparent ${GLOW * 0.05}cqw, #000 ${GLOW * 0.9}cqw, ${Array.from(
  { length: 11 },
  (_, i) =>
    `rgb(0 0 0 / ${((1 + Math.cos((Math.PI * i) / 10)) / 2).toFixed(3)}) ${GLOW + (FADE * i) / 10}cqw`,
).join(", ")})`;

function Hero({
  developerMode,
}: {
  developerMode?: { canary: boolean; enabled: boolean };
}) {
  const countClick = useDeveloperModeClicks(developerMode);
  const version = shownVersion(DEPLO_VERSION);
  return (
    <div className="relative h-52">
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 overflow-hidden"
        style={{
          top: `calc(100% - ${GLOW}cqw)`,
          height: `${GLOW + FADE}cqw`,
          maskImage: GLOW_MASK,
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.9, ease: "easeOut" }}
      >
        <div
          className="absolute inset-x-0 top-0"
          style={{ height: `${GLOW}cqw` }}
        >
          <LogoGlow unit="cqw" blur="6.25cqw" />
        </div>
      </motion.div>
      <div className="relative flex h-full flex-col items-center justify-center px-6">
        <motion.div
          initial={{ opacity: 0, filter: "blur(16px)", scale: 0 }}
          animate={{ opacity: 1, filter: "blur(0px)", scale: 1 }}
          transition={{ duration: 0.8, ease: EASE_SHEET }}
        >
          <DeploLogo className="text-4xl" />
        </motion.div>
        <button
          type="button"
          onClick={countClick}
          title={version}
          className="mt-4 max-w-full cursor-pointer truncate rounded-sm font-mono text-sm text-muted-foreground"
        >
          {version}
        </button>
      </div>
    </div>
  );
}

function Facts({ facts }: { facts?: AboutFacts }) {
  const t = useTranslations("platform.about");
  const tf = useTranslations("platform.facts");
  const later = (value: string | undefined) =>
    value ? <Cut>{value}</Cut> : <Bone>0.0.0-canary.0</Bone>;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 pt-3 pb-6">
      <Fact label={t("commit")}>
        {DEPLO_COMMIT ? (
          <Out
            href={`${GITHUB_URL}/commit/${DEPLO_COMMIT}`}
            label={DEPLO_COMMIT.slice(0, 7)}
            mono
          />
        ) : (
          <Cut>{t("unknown")}</Cut>
        )}
      </Fact>
      <Fact label={tf("runsOn")}>
        {later(facts && (facts.host ?? tf("notAdded")))}
      </Fact>
      <Fact label={tf("agent")} mono>
        {later(facts?.agent)}
      </Fact>
      <Fact label={tf("profile")}>
        {later(facts && tf(`profiles.${facts.profile}`))}
      </Fact>
    </dl>
  );
}

function Fact({
  label,
  mono,
  children,
}: {
  label: string;
  mono?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-1 flex min-w-0 text-sm font-medium",
          mono && "font-mono",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

// A long name or version ends in dots; the whole of it is in the title.
function Cut({ children }: { children: string }) {
  return (
    <span title={children} className="min-w-0 truncate">
      {children}
    </span>
  );
}

function Sections({ facts }: { facts?: AboutFacts }) {
  const t = useTranslations("platform.about");
  const to = useTranslations("platform.owner");
  const tShared = useTranslations("shared");
  const { notices, failed, retry } = useNotices();
  // A link to one license lands on the list.
  const listed = useSearchParams().has("license");
  const ref = DEPLO_COMMIT || "main";
  return (
    <Accordion
      type="single"
      collapsible
      defaultValue={listed ? "licenses" : undefined}
      className="border-t border-border"
    >
      <Section
        value="owner"
        icon={Crown}
        title={to("title")}
        summary={facts?.owner.name ?? ""}
      >
        {facts && <InstanceOwnerCard owner={facts.owner} />}
      </Section>
      <Section value="source" icon={Code} title={t("source")} summary={LICENSE}>
        <p className="max-w-md text-balance">
          {t.rich("description", {
            product: PRODUCT,
            strong: (c) => <strong>{c}</strong>,
          })}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-foreground">
          <Out href={`${GITHUB_URL}/tree/${ref}`} label="GitHub" />
          <Out href={`${GITHUB_URL}/blob/${ref}/LICENSE`} label={LICENSE} />
        </div>
      </Section>
      <Section
        value="licenses"
        icon={Scale}
        title={t("licenses")}
        summary={
          notices ? String(notices.length) : failed ? "" : <Bone>{"999"}</Bone>
        }
      >
        <div className="space-y-3 text-foreground">
          {failed ? (
            <LicensesFailed onRetry={retry} />
          ) : notices ? (
            <LicensesPanel notices={notices} />
          ) : (
            <LicensesPanelSkeleton />
          )}
          {notices && notices.length > 0 && (
            <Button asChild size="sm" variant="outline">
              <a href="/third-party-notices.txt" download>
                <Download className="size-4" />
                {tShared("download")}
              </a>
            </Button>
          )}
        </div>
      </Section>
    </Accordion>
  );
}

const LICENSE = "AGPL-3.0";

function Section({
  value,
  icon: Icon,
  title,
  summary,
  children,
}: {
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  summary: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <AccordionItem value={value} className="last:border-b-0">
      <AccordionTrigger className="min-w-0 gap-3 hover:no-underline">
        <span className="flex min-w-0 flex-1 items-center gap-3">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="shrink-0">{title}</span>
          <span
            title={typeof summary === "string" ? summary : undefined}
            className="min-w-0 flex-1 truncate text-end font-normal text-muted-foreground"
          >
            {summary}
          </span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-px">{children}</AccordionContent>
    </AccordionItem>
  );
}

function useNotices() {
  const [notices, setNotices] = React.useState<Notice[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (notices || failed) return;
    let live = true;
    loadNotices().then(
      (n) => live && setNotices(n),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [notices, failed]);
  return { notices, failed, retry: () => setFailed(false) };
}

function LicensesFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("platform.about");
  const tc = useTranslations("common");
  return (
    <EmptyState
      graphic={<LicensesFailedArt />}
      title={t("failed")}
      description={t("failedBody", { product: PRODUCT })}
      action={
        <Button variant="outline" onClick={onRetry}>
          {tc("tryAgain")}
        </Button>
      }
    />
  );
}

function Out({
  href,
  label,
  mono,
}: {
  href: string;
  label: string;
  mono?: boolean;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex items-center gap-1.5 hover:text-muted-foreground",
        mono && "font-mono",
      )}
    >
      {label}
      <ExternalLink className="size-3.5 text-muted-foreground" />
    </a>
  );
}
