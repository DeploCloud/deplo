import { Folder } from "lucide-react";
import { cn } from "@/lib/utils";

/** A folder or Project in a menu: filled with its colour, an outline when it has none. */
export function GroupIcon({
  color,
  className,
}: {
  color?: string | null;
  className?: string;
}) {
  return (
    <Folder
      className={cn("size-4", !color && "text-muted-foreground", className)}
      style={color ? { color, fill: color } : undefined}
    />
  );
}
