import type { ElementType } from "react";
import { Archive, DownloadCloud, Hammer, ServerCog } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { ServerRole } from "./server-role-options";

export type ServerUse = ServerRole | "import";

// Copy in servers.uses.<use>.
export const SERVER_USES: Record<ServerUse, { icon: ElementType }> = {
  everything: { icon: ServerCog },
  build: { icon: Hammer },
  storage: { icon: Archive },
  import: { icon: DownloadCloud },
};

export const SERVER_USE_IDS = Object.keys(SERVER_USES) as ServerUse[];

export function serverUse(server: {
  buildOnly: boolean;
  storageOnly: boolean;
  importOnly: boolean;
}): ServerUse {
  if (server.importOnly) return "import";
  if (server.buildOnly) return "build";
  if (server.storageOnly) return "storage";
  return "everything";
}

export function ServerUseBadge({ use }: { use: ServerUse }) {
  const t = useTranslations("servers.uses");
  const { icon: Icon } = SERVER_USES[use];
  return (
    <Badge variant="muted" className="shrink-0 gap-1" title={t(`${use}.title`)}>
      <Icon className="size-3" />
      {t(`${use}.label`)}
    </Badge>
  );
}
