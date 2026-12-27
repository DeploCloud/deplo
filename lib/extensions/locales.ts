import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Manifest } from "@deplocloud/sdk/manifest";

import { installationDir } from "./files";
import type { ManifestChanges, ManifestDiff } from "./manifest-diff";

export type Messages = Record<string, string>;

// Decoded as checkPackage does, which takes a byte order mark.
function parse(raw: Uint8Array | undefined): Messages {
  try {
    const json = JSON.parse(new TextDecoder().decode(raw)) as unknown;
    if (!json || typeof json !== "object" || Array.isArray(json)) return {};
    return Object.fromEntries(
      Object.entries(json).filter(([, v]) => typeof v === "string"),
    ) as Messages;
  } catch {
    return {};
  }
}

const fileOf = (lang: string) => `locales/${lang}.json`;

/** An installed package's messages in `lang`, each missing key filled from English. */
export async function extensionMessages(
  installationId: string,
  lang: string,
): Promise<Messages> {
  const read = (l: string) =>
    readFile(join(installationDir(installationId), fileOf(l))).then(
      parse,
      () => ({}),
    );
  const [en, own] = await Promise.all([
    read("en"),
    lang === "en" ? {} : read(lang),
  ]);
  return { ...en, ...own };
}

/** The same, for a package that is only uploaded. */
export function packageMessages(
  contents: ReadonlyMap<string, Uint8Array>,
  lang: string,
): Messages {
  const read = (l: string) => parse(contents.get(fileOf(l)));
  return { ...read("en"), ...read(lang) };
}

const permissionText = (m: Messages, u: { name: string; label: string }) =>
  m[`permissions.${u.name}`] ?? u.label;
const webhookText = (m: Messages, w: { id: string; label: string }) =>
  m[`webhooks.${w.id}.label`] ?? w.label;
export const pageText = (m: Messages, p: { path: string; title: string }) =>
  m[`pages.${p.path}.title`] ?? p.title;

/** The manifest with the texts people read in the language of `messages`; what Deplo acts on never changes. */
export function localizeManifest<T extends Partial<Manifest>>(
  manifest: T,
  messages: Messages,
): T {
  const { name, description, ui, user_permissions, webhooks, settings } =
    manifest;
  return {
    ...manifest,
    name: messages.name ?? name,
    description: messages.description ?? description,
    ui: ui && {
      ...ui,
      pages: ui.pages?.map((p) => ({ ...p, title: pageText(messages, p) })),
    },
    user_permissions: user_permissions?.map((u) => ({
      ...u,
      label: permissionText(messages, u),
    })),
    webhooks: webhooks?.map((w) => ({
      ...w,
      label: webhookText(messages, w),
    })),
    settings:
      settings &&
      Object.fromEntries(
        Object.entries(settings).map(([k, s]) => [
          k,
          { ...s, label: messages[`settings.${k}.label`] ?? s.label },
        ]),
      ),
  };
}

function localizeChanges(c: ManifestChanges, m: Messages): ManifestChanges {
  return {
    ...c,
    userPermissions: c.userPermissions.map((u) => ({
      ...u,
      label: permissionText(m, u),
    })),
    pages: c.pages.map((p) => ({ ...p, title: pageText(m, p) })),
    webhooks: c.webhooks.map((w) => ({ ...w, label: webhookText(m, w) })),
  };
}

/** After the diff, never before it: a translation a version adds is not a change of what it does. */
export function localizeDiff(
  diff: ManifestDiff,
  installed: Messages,
  next: Messages,
): ManifestDiff {
  return {
    ...diff,
    added: localizeChanges(diff.added, next),
    removed: localizeChanges(diff.removed, installed),
    changed: diff.changed.map(({ before, after }) => ({
      before: { ...before, label: permissionText(installed, before) },
      after: { ...after, label: permissionText(next, after) },
    })),
  };
}
