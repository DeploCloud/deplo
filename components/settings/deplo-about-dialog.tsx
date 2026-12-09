"use client";

import * as React from "react";
import { Download, ExternalLink, Scale } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { EmptyState } from "@/components/shared/empty-state";
import {
  LicensesPanel,
  LicensesPanelSkeleton,
  type Notice,
} from "@/components/settings/licenses-panel";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { gqlAction } from "@/lib/graphql-client";
import { GITHUB_URL } from "@/lib/links";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { DEPLO_COMMIT, DEPLO_DEV_BUILD, DEPLO_VERSION } from "@/lib/version";
import { LicensesFailedArt } from "@/components/art/settings";

/** A developer-mode build is named by its commit alone. */
export function shownVersion(version: string): string {
  return DEPLO_DEV_BUILD ? `dev ${DEPLO_COMMIT.slice(0, 7)}` : `v${version}`;
}

const CLICKS_TO_ENABLE = 10;
const CLICK_GAP_MS = 2000;

// Ten clicks on the version turn developer mode on; it needs Canary releases on first.
function useDeveloperModeClicks(state?: { canary: boolean; enabled: boolean }) {
  const t = useTranslations("platform.about");
  const router = useRouter();
  const clicks = React.useRef({ n: 0, at: 0 });
  return async () => {
    if (!state?.canary || state.enabled) return;
    const c = clicks.current;
    const now = Date.now();
    c.n = now - c.at < CLICK_GAP_MS ? c.n + 1 : 1;
    c.at = now;
    if (c.n < CLICKS_TO_ENABLE) return;
    c.n = 0;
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
  };
}

// Written next to the build by scripts/third-party-notices.mjs; a build without it lists nothing.
async function loadNotices(): Promise<Notice[]> {
  const res = await fetch("/third-party-notices.json");
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export function DeploAboutDialog({
  open,
  onOpenChange,
  developerMode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  developerMode?: { canary: boolean; enabled: boolean };
}) {
  const t = useTranslations("platform.about");
  const tc = useTranslations("common");
  const tShared = useTranslations("shared");
  const countClick = useDeveloperModeClicks(developerMode);
  const [notices, setNotices] = React.useState<Notice[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!open || notices || failed) return;
    let live = true;
    loadNotices().then(
      (n) => live && setNotices(n),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [open, notices, failed]);

  const ref = DEPLO_COMMIT || "main";
  const loading = notices === null && !failed;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        selfManaged
        className="h-[46rem] max-h-[85vh] max-w-3xl grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0"
      >
        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
          <div className="space-y-4 border-b border-border p-4 pr-12 sm:p-6 sm:pr-12">
            <div className="space-y-1">
              <DialogTitle>{t("title", { product: "Deplo" })}</DialogTitle>
              <DialogDescription>
                {t.rich("description", {
                  product: "Deplo",
                  strong: (c) => <strong>{c}</strong>,
                })}
              </DialogDescription>
            </div>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Row label={t("version")}>
                <button
                  type="button"
                  onClick={countClick}
                  className="cursor-pointer font-mono"
                >
                  {shownVersion(DEPLO_VERSION)}
                </button>
              </Row>
              <Row label={t("commit")}>
                {DEPLO_COMMIT ? (
                  <Out
                    href={`${GITHUB_URL}/commit/${DEPLO_COMMIT}`}
                    label={DEPLO_COMMIT.slice(0, 7)}
                    mono
                  />
                ) : (
                  <span className="text-muted-foreground">{t("unknown")}</span>
                )}
              </Row>
              <Row label={t("license")}>
                <Out
                  href={`${GITHUB_URL}/blob/${ref}/LICENSE`}
                  label="AGPL-3.0"
                />
              </Row>
              <Row label={t("source")}>
                <Out href={`${GITHUB_URL}/tree/${ref}`} label="GitHub" />
              </Row>
            </dl>
          </div>

          <div className="focus-safe-scroll min-h-0 space-y-3 overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <SettingsSection icon={Scale} title={t("licenses")} />
                {!failed && (
                  <Bone box loading={loading}>
                    <Badge variant="secondary" className="tabular-nums">
                      {notices?.length ?? 999}
                    </Badge>
                  </Bone>
                )}
              </div>
              {(loading || (notices?.length ?? 0) > 0) && (
                <Button asChild size="sm" variant="outline">
                  <a href="/third-party-notices.txt" download>
                    <Download className="size-4" />
                    {tShared("download")}
                  </a>
                </Button>
              )}
            </div>
            {failed ? (
              <EmptyState
                graphic={<LicensesFailedArt />}
                title={t("failed")}
                description={t("failedBody", { product: "Deplo" })}
                action={
                  <Button variant="outline" onClick={() => setFailed(false)}>
                    {tc("tryAgain")}
                  </Button>
                }
              />
            ) : notices ? (
              <LicensesPanel notices={notices} />
            ) : (
              <LicensesPanelSkeleton />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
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
