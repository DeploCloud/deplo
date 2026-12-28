"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const clampTo = (min: number, max: number, value: string) =>
  Math.min(max, Math.max(min, Math.trunc(Number(value) || min)));

/** An emptied field is not the smallest number: the save bar holds the save and points at it. */
export const emptyNumber = (value: string) => (value.trim() ? null : "empty");

export function UnitNumberInput({
  id,
  min,
  max,
  value,
  onChange,
  unit,
  wide = false,
}: {
  id: string;
  min: number;
  max: number;
  value: string;
  onChange: (value: string) => void;
  unit: string;
  wide?: boolean;
}) {
  return (
    <div className={cn("relative", wide ? "w-32" : "w-28")}>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          wide ? "pr-16" : "pr-12",
          "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        )}
      />
      <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-xs font-medium text-muted-foreground">
        {unit}
      </span>
    </div>
  );
}
