import "server-only";

import {
  type Manifest,
  readAction,
  type SlotName,
} from "@deplocloud/sdk/manifest";
import { eq, and } from "drizzle-orm";

import { getDb } from "../db/client";
import { extensionBadges } from "../db/schema/control-plane/extensions";
import { workerHealth } from "../extensions/breaker";
import { extensionMessages } from "../extensions/locales";
import {
  functionPermissionProblem,
  type FunctionPerson,
} from "../extensions/judge";
import {
  type ExtensionPageLink,
  extensionViewer,
  mayClickSome,
  pagesOf,
  uiBase,
} from "./extension-pages";
import { hasAppCapability } from "./node-access";

export type BadgeTone = "neutral" | "success" | "warning" | "error";

export type SlotAction = { label: string } & (
  | { fn: string; sensitive: boolean }
  | { page: ExtensionPageLink; modal: boolean }
);

/** What one extension draws beside an app: nothing here ever runs its worker. */
export interface AppSlot {
  installationId: string;
  name: string;
  iconUrl: string | null;
  title: string;
  page: ExtensionPageLink | null;
  badge: { label: string; tone: BadgeTone } | null;
  actions: SlotAction[];
  // What a page opened in a dialog needs; null when no action opens one.
  frame: {
    base: string;
    pages: ExtensionPageLink[];
    messages: Record<string, string>;
  } | null;
}

const SLOT: SlotName = "app.sidebar";

/** The slots of an app's page for the person who looks; one whose worker is failing or paused draws nothing. */
export async function listAppSlots(
  appId: string,
  lang: string,
): Promise<AppSlot[]> {
  const viewer = await extensionViewer();
  if (!viewer) return [];
  const drawn = viewer.rows.filter(
    (r) => (r.manifest as Manifest).slots?.[SLOT],
  );
  if (drawn.length === 0) return [];
  if (!(await hasAppCapability(appId, "view"))) return [];
  const [health, badges] = await Promise.all([
    workerHealth(drawn),
    getDb()
      .select()
      .from(extensionBadges)
      .where(
        and(eq(extensionBadges.appId, appId), eq(extensionBadges.slot, SLOT)),
      ),
  ]);
  const slots = await Promise.all(
    drawn.map(async (row): Promise<AppSlot | null> => {
      const m = row.manifest as Manifest;
      const slot = m.slots![SLOT]!;
      if (m.worker && health.get(row.id)?.state !== "running") return null;
      // As in the sidebar, a function they may click makes it visible; one with none is only a badge, for everyone.
      const sees = mayClickSome(m, viewer.person);
      if (!sees && Object.keys(m.actions ?? {}).length > 0) return null;
      const messages = await extensionMessages(row.id, lang);
      const { name, iconUrl, pages } = pagesOf(row, messages);
      const pageAt = (path?: string) =>
        (sees && pages.find((p) => p.path === path)) || null;
      const actions = (slot.actions ?? []).flatMap((a): SlotAction[] => {
        const label =
          messages[`slots.${SLOT}.${"page" in a ? a.page : a.function}`] ??
          a.label;
        if ("page" in a) {
          const page = pageAt(a.page);
          return page ? [{ label, page, modal: a.modal ?? false }] : [];
        }
        return mayClickOn(m, a.function, viewer.person)
          ? [{ label, fn: a.function, sensitive: a.sensitive ?? false }]
          : [];
      });
      const badge = badges.find((b) => b.installationId === row.id);
      const page = pageAt(slot.page);
      if (!badge && !page && actions.length === 0) return null;
      return {
        installationId: row.id,
        name,
        iconUrl,
        title: messages[`slots.${SLOT}.title`] ?? slot.title,
        page,
        badge: badge
          ? {
              label: messages[badge.label] ?? badge.label,
              tone: badge.tone as BadgeTone,
            }
          : null,
        actions,
        frame: actions.some((a) => "page" in a && a.modal)
          ? { base: uiBase(row.id), pages, messages }
          : null,
      };
    }),
  );
  return slots.filter((s) => s !== null);
}

// A slot sends `{ appId }`: a function that takes its resource from anywhere else could only be refused.
function mayClickOn(m: Manifest, fn: string, person: FunctionPerson): boolean {
  const entry = m.actions?.[fn];
  if (!entry) return false;
  const action = readAction(entry);
  const { resource } = action;
  return (
    functionPermissionProblem(
      action,
      {
        ...person,
        reachesResource: resource?.kind === "app" && resource.field === "appId",
      },
      m,
    ) === null
  );
}
