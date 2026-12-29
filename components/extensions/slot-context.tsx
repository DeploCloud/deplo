"use client";

import * as React from "react";
import type { SlotName } from "@deplocloud/sdk/manifest";

import { LivePulse } from "@/components/layout/team-pulse";
import type { ExtensionSlot, SlotsById } from "@/lib/data/extensions/slots";

export type Slots = Partial<Record<SlotName, SlotsById>>;

const Context = React.createContext<Slots>({});
const NONE: ExtensionSlot[] = [];

/** What the extensions draw under it, read by whichever row, menu or button is the slot. */
export function SlotsProvider({
  slots,
  children,
}: {
  slots: Slots;
  children: React.ReactNode;
}) {
  const outer = React.useContext(Context);
  const all = React.useMemo(() => ({ ...outer, ...slots }), [outer, slots]);
  const any = Object.values(slots).some((s) => Object.keys(s).length > 0);
  return (
    <Context value={all}>
      {any && <LivePulse kind="extension" />}
      {children}
    </Context>
  );
}

/** The slots on one resource; without an id, those of a slot that is about none. */
export const useSlots = (slot: SlotName, id = ""): ExtensionSlot[] =>
  React.useContext(Context)[slot]?.[id] ?? NONE;
