"use client";

import * as React from "react";
import type { DropdownMessage, DropdownOption } from "@deplocloud/sdk/ui";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";

type Row = DropdownOption & { index: number };

/** Neighbours of one `<optgroup>` together, in the page's order. */
function groups(options: DropdownOption[]) {
  const out: { label?: string; rows: Row[] }[] = [];
  options.forEach((option, index) => {
    const last = out.at(-1);
    if (last && last.label === option.group)
      last.rows.push({ ...option, index });
    else out.push({ label: option.group, rows: [{ ...option, index }] });
  });
  return out;
}

/** The panel's Select, open over the `<select>` of a page. Its trigger is that one, so it is not drawn here. */
export function ExtensionDropdown({
  message,
  onClose,
  onFocusBack,
}: {
  message: DropdownMessage;
  onClose: (picked: number | null) => void;
  onFocusBack: () => void;
}) {
  const picked = React.useRef<number | null>(null);
  const { x: left, y: top, width, height } = message.rect;
  return (
    <Select
      open
      value={message.selected < 0 ? "" : String(message.selected)}
      onValueChange={(value) => (picked.current = Number(value))}
      onOpenChange={(open) => !open && onClose(picked.current)}
    >
      <SelectTrigger
        aria-hidden
        tabIndex={-1}
        className="pointer-events-none absolute p-0 opacity-0 max-md:h-auto"
        style={{ left, top, width, height }}
      />
      <SelectContent
        aria-label={message.label || undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onFocusBack();
        }}
      >
        {groups(message.options).map(({ label, rows }) => (
          <SelectGroup key={rows[0].index}>
            {label && <SelectLabel>{label}</SelectLabel>}
            {rows.map((row) => (
              <SelectItem
                key={row.index}
                value={String(row.index)}
                disabled={row.disabled}
              >
                {row.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
