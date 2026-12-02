import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function BetaChip({ className }: { className?: string }) {
  return (
    <Badge
      variant="info"
      className={cn("text-[10px] font-normal uppercase", className)}
    >
      Beta
    </Badge>
  );
}
