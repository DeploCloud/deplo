"use client";

import * as React from "react";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useFormats } from "@/lib/i18n/format";

export function TimeAgo({ at, live = false }: { at: string; live?: boolean }) {
  const [, tick] = React.useState(0);
  const f = useFormats();
  React.useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [live]);

  return (
    <SimpleTooltip content={f.full(at)}>
      <span suppressHydrationWarning>{f.timeAgo(at)}</span>
    </SimpleTooltip>
  );
}
