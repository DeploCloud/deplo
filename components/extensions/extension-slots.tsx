import type { SlotName } from "@deplocloud/sdk/manifest";
import { getLocale } from "next-intl/server";

import { listSlots, type SlotsById } from "@/lib/data/extensions/slots";
import { SlotsProvider } from "./slot-context";

/** Reads the slots a page has room for, each on the resources the page shows, for what it draws inside. */
export async function ExtensionSlots({
  of,
  children,
}: {
  of: Partial<Record<SlotName, string[]>>;
  children: React.ReactNode;
}) {
  const lang = await getLocale();
  const slots: Partial<Record<SlotName, SlotsById>> = Object.fromEntries(
    await Promise.all(
      Object.entries(of).map(async ([slot, ids]) => [
        slot,
        await listSlots(slot as SlotName, ids, lang),
      ]),
    ),
  );
  return <SlotsProvider slots={slots}>{children}</SlotsProvider>;
}
