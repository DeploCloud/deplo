import { Folder } from "lucide-react";
import { cn } from "@/lib/utils";

/** A folder or Project in a menu: filled with its colour, an outline when it has none. */
export function GroupIcon({ color }: { color?: string | null }) {
  return (
    <Folder
      className={cn("size-4", !color && "text-muted-foreground")}
      style={color ? { color, fill: color } : undefined}
    />
  );
}
