"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";

// The typed text stays while it is not a port yet, so the field can be cleared and retyped.
export function PortInput({
  port,
  onPortChange,
  ...props
}: Omit<React.ComponentProps<"input">, "type" | "value" | "onChange"> & {
  port: number;
  onPortChange: (port: number) => void;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  return (
    <Input
      {...props}
      type="number"
      inputMode="numeric"
      min={1}
      value={draft ?? String(port)}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        const n = Number(text);
        if (text.trim() !== "" && Number.isInteger(n) && n > 0) onPortChange(n);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
