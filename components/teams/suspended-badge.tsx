import { CirclePause } from "lucide-react";
import { Badge } from "@/components/ui/badge";

// DEP-279: one look for a suspended team or App, wherever staff or its members see it.
export function SuspendedBadge({ label }: { label: string }) {
  return (
    <Badge variant="warning" className="gap-1">
      <CirclePause className="size-3" />
      {label}
    </Badge>
  );
}
