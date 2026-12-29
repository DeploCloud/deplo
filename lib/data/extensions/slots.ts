import "server-only";

import {
  type HostCallInput,
  type Manifest,
  MAX_SLOT_ACTION,
  MAX_SLOT_TITLE,
  readAction,
  SLOT_SHAPES,
  type SlotName,
} from "@deplocloud/sdk/manifest";
import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { extensionBadges } from "../../db/schema/control-plane/extensions";
import { workerHealth } from "../../extensions/breaker";
import { extensionMessages } from "../../extensions/locales";
import {
  functionPermissionProblem,
  type FunctionPerson,
} from "../../extensions/judge/function-permission";
import {
  type ExtensionPageLink,
  extensionViewer,
  mayClickSome,
  pagesOf,
  uiBase,
} from "./pages";

export type BadgeTone = "neutral" | "success" | "warning" | "error";

export type SlotAction = { label: string } & (
  | { fn: string; sensitive: boolean }
  | { page: ExtensionPageLink; modal: boolean }
);

/** What one extension draws in one slot: nothing here ever runs its worker. */
export interface ExtensionSlot {
  installationId: string;
  slug: string;
  name: string;
  iconUrl: string | null;
  title: string;
  page: ExtensionPageLink | null;
  badge: { label: string; tone: BadgeTone } | null;
  rows: { label: string; value: string; tone: BadgeTone }[];
  points: { at: number; value: number }[];
  actions: SlotAction[];
  // What a page opened in a dialog needs; null when no action opens one.
  frame: {
    base: string;
    pages: ExtensionPageLink[];
    messages: Record<string, string>;
  } | null;
}

/** By the id of the resource drawn on; under "" for a slot that is about none. */
export type SlotsById = Record<string, ExtensionSlot[]>;

type Row = typeof extensionBadges.$inferSelect;

/**
 * A slot on each of `ids`, resources the caller has already found the person may see. An extension whose worker is
 * failing or paused draws nothing.
 */
export async function listSlots(
  slot: SlotName,
  ids: string[],
  lang: string,
): Promise<SlotsById> {
  const viewer = await extensionViewer();
  const drawing =
    viewer?.rows.filter((r) => (r.manifest as Manifest).slots?.[slot]) ?? [];
  const { on, ...shape } = SLOT_SHAPES[slot];
  const subjects = on ? ids : [""];
  if (!viewer || drawing.length === 0 || subjects.length === 0) return {};
  const [health, contents] = await Promise.all([
    workerHealth(drawing),
    on
      ? getDb()
          .select()
          .from(extensionBadges)
          .where(
            and(
              eq(extensionBadges.slot, slot),
              inArray(extensionBadges[on], ids),
            ),
          )
      : [],
  ]);
  const found: SlotsById = {};
  for (const row of drawing) {
    const m = row.manifest as Manifest;
    const declared = m.slots![slot]!;
    if (m.worker && health.get(row.id)?.state !== "running") continue;
    // As in the sidebar, a function they may click makes it visible; one with none is only a badge, for everyone.
    const sees = mayClickSome(m, viewer.person);
    if (!sees && Object.keys(m.actions ?? {}).length > 0) continue;
    const messages = await extensionMessages(row.id, lang);
    const { name, iconUrl, pages } = pagesOf(row, messages);
    // `app.sidebar` came before the sizes of the others.
    const fit = (text: string, max: number) =>
      slot === "app.sidebar" ? text : cut(text, max);
    const pageAt = (path?: string) =>
      (sees && pages.find((p) => p.path === path)) || null;
    const actions = (declared.actions ?? []).flatMap((a): SlotAction[] => {
      const label = fit(
        messages[`slots.${slot}.${"page" in a ? a.page : a.function}`] ??
          a.label,
        MAX_SLOT_ACTION,
      );
      if ("page" in a) {
        const page = pageAt(a.page);
        // The search is on every page: a dialog's texts would travel with each one.
        const modal = slot !== "search" && (a.modal ?? false);
        return page ? [{ label, page, modal }] : [];
      }
      return mayClickOn(m, a.function, viewer.person, on)
        ? [{ label, fn: a.function, sensitive: a.sensitive ?? false }]
        : [];
    });
    const page = pageAt(declared.page);
    const same = {
      installationId: row.id,
      slug: row.slug,
      name,
      iconUrl,
      title: fit(
        messages[`slots.${slot}.title`] ?? declared.title,
        MAX_SLOT_TITLE,
      ),
      page,
      actions,
      frame: actions.some((a) => "page" in a && a.modal)
        ? { base: uiBase(row.id), pages, messages }
        : null,
    };
    for (const id of subjects) {
      const content = contents.find(
        (c) => c.installationId === row.id && on && c[on] === id,
      );
      // A slot of badges or lines alone is nothing without them.
      const bare = shape.label && !shape.actions && slot !== "app.sidebar";
      if (!content && (bare || (!page && actions.length === 0))) continue;
      (found[id] ??= []).push({ ...same, ...drawn(content, shape, messages) });
    }
  }
  return found;
}

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

function drawn(
  content: Row | undefined,
  { label = 0 }: { label?: number },
  messages: Record<string, string>,
): Pick<ExtensionSlot, "badge" | "rows" | "points"> {
  const say = (text: string, max: number) => cut(messages[text] ?? text, max);
  const rows = (content?.rows ?? []) as NonNullable<
    HostCallInput<"ui.slot">["rows"]
  >;
  return {
    badge: content?.label
      ? {
          label: say(content.label, label),
          tone: content.tone as BadgeTone,
        }
      : null,
    rows: rows.map((r) => ({
      label: say(r.label, 40),
      value: say(r.value, 24),
      tone: r.tone ?? "neutral",
    })),
    points: (content?.points ?? []) as ExtensionSlot["points"],
  };
}

// The resource a slot's function is sent: one that takes it from anywhere else could only be refused.
const SENT: Partial<
  Record<
    NonNullable<(typeof SLOT_SHAPES)[SlotName]["on"]>,
    { kind: string; field: string }
  >
> = {
  appId: { kind: "app", field: "appId" },
  deploymentId: { kind: "app", field: "appId" },
  databaseId: { kind: "database", field: "databaseId" },
};

function mayClickOn(
  m: Manifest,
  fn: string,
  person: FunctionPerson,
  on: (typeof SLOT_SHAPES)[SlotName]["on"],
): boolean {
  const entry = m.actions?.[fn];
  if (!entry) return false;
  const action = readAction(entry);
  const { resource } = action;
  const sent = on && SENT[on];
  return (
    functionPermissionProblem(
      action,
      {
        ...person,
        reachesResource:
          !!sent &&
          resource?.kind === sent.kind &&
          resource.field === sent.field,
      },
      m,
    ) === null
  );
}
