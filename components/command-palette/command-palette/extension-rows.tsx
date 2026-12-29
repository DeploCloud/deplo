"use client";

import * as React from "react";

import {
  type SlotOn,
  useSlotActions,
} from "@/components/extensions/slot-actions";
import { useSlots } from "@/components/extensions/slot-context";
import {
  ExtensionIcon,
  useExtensionPages,
} from "@/components/layout/extension-pages";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import type { ExtensionSlot, SlotAction } from "@/lib/data/extensions/slots";
import { foldQuery } from "@/lib/match-query";
import { closePalette } from "../palette-open";

const SHOWN = 6;
const NOWHERE: SlotOn = {};

export interface ExtensionRow {
  id: string;
  label: string;
  extension: string;
  iconUrl: string | null;
  // Where it goes; else what it runs.
  href?: string;
  run?: { slot: ExtensionSlot; action: SlotAction };
}

/** The pages of the extensions, and what they add to the search, that the query names. */
export function useExtensionRows(query: string): ExtensionRow[] {
  const extensions = useExtensionPages();
  const slots = useSlots("search");
  return React.useMemo(() => {
    const words = foldQuery(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const rows: ExtensionRow[] = [
      ...extensions.flatMap((e) =>
        e.pages.map((p) => ({
          id: `extension:${p.href}`,
          label: p.title,
          extension: e.name,
          iconUrl: p.iconUrl,
          href: p.href,
        })),
      ),
      ...slots.flatMap((slot) =>
        slot.actions.map((action) => ({
          id: `extension:${slot.slug}:${"fn" in action ? action.fn : action.label}`,
          label: action.label,
          extension: slot.name,
          iconUrl: slot.iconUrl,
          run: { slot, action },
        })),
      ),
    ];
    return rows
      .filter((r) => {
        const text = foldQuery(`${r.extension} ${r.label}`);
        return words.every((w) => text.includes(w));
      })
      .slice(0, SHOWN);
  }, [query, extensions, slots]);
}

export function ExtensionRows({
  heading,
  rows,
  onOpen,
}: {
  heading: string;
  rows: ExtensionRow[];
  onOpen: (id: string, label: string, href: string) => void;
}) {
  const { act } = useSlotActions();
  if (rows.length === 0) return null;
  return (
    <CommandGroup heading={heading}>
      {rows.map((r) => (
        <CommandItem
          key={r.id}
          value={r.id}
          onSelect={() => {
            if (r.href) return onOpen(r.id, r.label, r.href);
            closePalette();
            act(r.run!.slot, r.run!.action, NOWHERE);
          }}
        >
          <ExtensionIcon
            url={r.iconUrl}
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="truncate">{r.label}</span>
          {r.label !== r.extension && (
            <span className="ms-auto shrink-0 truncate text-xs text-muted-foreground max-md:hidden">
              {r.extension}
            </span>
          )}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
