import { getTranslations } from "next-intl/server";
import { ArrowRight, CircleArrowUp, TriangleAlert } from "lucide-react";

import Link from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { storeUpdateLine } from "@/lib/apps/store-update-state";
import { getStoreApp } from "@/lib/data/app-store/read";

/** One quiet line on the App's page while an update waits for someone, runs or failed. */
export async function StoreUpdateLine({
  appId,
  slug,
}: {
  appId: string;
  slug: string;
}) {
  const store = await getStoreApp(appId);
  const line = store && storeUpdateLine(store);
  if (!line) return null;
  const t = await getTranslations("appSettings.updates");
  const to = { version: store.last?.toVersion ?? "" };
  const from = { version: store.last?.fromVersion ?? "" };
  const next = { version: store.next?.version ?? "" };
  const text = {
    running: () => t("running.title", to),
    goingBack: () => t("running.back", from),
    stuck: () => t("last.stuck", from),
    failed: () => t("last.failed", to),
    needsYou: () => t("needsYou", next),
    security: () => t("state.security", next),
    available: () => t("state.available", next),
  }[line]();
  const Icon =
    line === "running" || line === "goingBack"
      ? Spinner
      : line === "failed" || line === "stuck"
        ? TriangleAlert
        : CircleArrowUp;
  return (
    <Link
      href={`/apps/${slug}/settings/updates`}
      className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm transition-colors hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">{text}</span>
      <span className="shrink-0 text-muted-foreground max-sm:sr-only">
        {t("open")}
      </span>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
