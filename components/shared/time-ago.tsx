"use client";

import { SimpleTooltip } from "@/components/ui/tooltip";
import { useFormats } from "@/lib/i18n/format";

export function TimeAgo({ at }: { at: string }) {
  const f = useFormats();

  return (
    <SimpleTooltip content={f.full(at)}>
      <span suppressHydrationWarning>{f.timeAgo(at)}</span>
    </SimpleTooltip>
  );
}
