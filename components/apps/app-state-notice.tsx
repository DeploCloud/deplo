import { CirclePause } from "lucide-react";
import { getTranslations } from "next-intl/server";

// DEP-279: every page of a suspended App says so above its content. A closing App is not shown at all.
export async function AppStateNotice({ payUrl }: { payUrl?: string | null }) {
  const t = await getTranslations("teams.lifecycle.banner");
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-wash-strong px-4 py-3 text-sm"
    >
      <CirclePause
        className="mt-0.5 size-4 shrink-0 text-warning"
        aria-hidden
      />
      <p className="flex-1 text-balance">{t("appSuspended")}</p>
      {payUrl && (
        <a
          href={payUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 font-medium underline underline-offset-2 hover:no-underline"
        >
          {t("pay")}
        </a>
      )}
    </div>
  );
}
