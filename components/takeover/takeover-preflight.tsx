import { HardDrive, PlugZap } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { takeoverPreflight } from "@/lib/data/takeover";
import { formatBytes } from "@/lib/utils";

export async function TakeoverPreflight() {
  const pre = await takeoverPreflight();
  if (!pre) return null;
  if (pre.agentReady && !pre.diskTight) return null;
  const t = await getTranslations("takeover.preflight");

  return (
    <div className="grid gap-2 rounded-xl border border-warning/40 bg-warning-wash p-3 leading-relaxed">
      {!pre.agentReady && (
        <Line
          icon={<PlugZap className="mt-0.5 size-4 shrink-0 text-destructive" />}
          title={t("agentTitle")}
          body={t("agentBody", { detail: pre.agentMessage })}
        />
      )}
      {pre.diskTight && (
        <Line
          icon={<HardDrive className="mt-0.5 size-4 shrink-0 text-warning" />}
          title={t("diskTitle", {
            free: formatBytes(pre.diskFreeBytes),
            total: formatBytes(pre.diskTotalBytes),
          })}
          body={t("diskBody")}
        />
      )}
    </div>
  );
}

function Line({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="flex items-start gap-2">
      {icon}
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}
