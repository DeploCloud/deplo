import { SENSITIVE_EVENTS } from "@deplocloud/sdk/manifest";

import { CAPABILITY_META } from "../capabilities";
import { EXTENSION_ACTIONS, INSTANCE, isExtensionAction } from "./catalog";

// One plain sentence per group of catalog names (architecture §9); the keys live in platform.extensions.plain.
const SENTENCES = {
  appsRead: ["apps.list", "apps.read"],
  appsCreate: ["apps.create"],
  appsDeploy: ["apps.deploy", "apps.redeploy", "apps.deploy.cancel"],
  appsRollback: ["apps.rollback"],
  appsControl: ["apps.start", "apps.stop", "apps.restart"],
  appsConfigure: ["apps.configure"],
  appsDelete: ["apps.delete"],
  appsMove: ["apps.move"],
  appsConsole: ["apps.console"],
  appsPreviews: ["apps.previews.manage"],
  appsCrons: ["apps.crons.manage"],
  appsSecurity: ["apps.security.ignore"],
  domainsRead: ["domains.read"],
  domainsWrite: ["domains.write", "domains.delete"],
  basicAuth: ["apps.basic_auth.write"],
  envRead: ["apps.env.read"],
  envWrite: ["apps.env.write", "apps.env.delete"],
  secretsReveal: ["secrets.reveal"],
  databasesRead: ["databases.list", "databases.read"],
  databasesCreate: ["databases.create"],
  databasesConfigure: ["databases.configure"],
  databasesControl: ["databases.start", "databases.stop", "databases.restart"],
  databasesDelete: ["databases.delete"],
  databasesConsole: ["databases.console"],
  backupsRead: ["backups.read"],
  backupsRun: ["backups.run", "backups.schedule.write"],
  backupsRestore: ["backups.restore"],
  backupsDelete: ["backups.delete"],
  foldersWrite: ["folders.create", "folders.organize"],
  foldersDelete: ["folders.delete"],
  projectsWrite: ["projects.create", "projects.organize"],
  projectsDelete: ["projects.delete"],
  environments: ["environments.manage"],
  logs: ["logs.read"],
  metrics: ["metrics.read"],
  monitoring: ["monitoring.manage"],
  activity: ["activity.read"],
  teamRead: ["team.read", "members.read"],
  notifications: ["notifications.manage"],
  registries: ["registries.manage"],
  serversRead: ["servers.read"],
  serversManage: ["servers.manage"],
  storage: ["storage.read", "storage.write"],
  cron: ["cron"],
  toast: ["ui.toast"],
} as const;

export type SentenceKey =
  | keyof typeof SENTENCES
  | "fetch"
  | "fetchConfigurable"
  | "events"
  | "slot"
  | "unknown";

export interface PlainSentence {
  key: SentenceKey;
  // The parameter after the colon: a host, a setting, an event or a slot.
  param?: string;
  // The exact catalog names behind it, for "Show details".
  names: string[];
  sensitive: boolean;
}

const KEY_OF = new Map<string, SentenceKey>(
  Object.entries(SENTENCES).flatMap(([key, names]) =>
    names.map((n) => [n, key as SentenceKey] as const),
  ),
);
const ORDER = [...KEY_OF.values()];

const PARAMETRIZED: Record<string, SentenceKey> = {
  "net.fetch": "fetch",
  "net.fetch.configurable": "fetchConfigurable",
  "events.subscribe": "events",
  "ui.slot": "slot",
};

const SENSITIVE = new Set(
  SENSITIVE_EVENTS.map((e) => `events.subscribe: ${e}`),
);

/** A security event is sensitive, and a Deplo action when its capability is (CAPABILITY_META); the instance one carries no flag yet. */
export function isSensitive(name: string): boolean {
  if (SENSITIVE.has(name)) return true;
  if (!isExtensionAction(name)) return false;
  const cap = EXTENSION_ACTIONS[name].capability;
  return cap !== INSTANCE && CAPABILITY_META[cap].sensitive === true;
}

export const isDestination = (name: string) => name.startsWith("net.fetch");

/** The manifest's permissions as plain sentences, sensitive first, each with the catalog names it stands for. */
export function plainSentences(
  permissions: readonly string[],
): PlainSentence[] {
  const out = new Map<string, PlainSentence>();
  for (const name of permissions) {
    const [base, param] = name.split(": ", 2);
    const key: SentenceKey =
      param === undefined
        ? (KEY_OF.get(base) ?? "unknown")
        : (PARAMETRIZED[base] ?? "unknown");
    const id = key === "unknown" ? name : `${key}:${param ?? ""}`;
    const s = out.get(id) ?? {
      key,
      ...(param !== undefined || key === "unknown"
        ? { param: param ?? name }
        : {}),
      names: [],
      sensitive: false,
    };
    s.names.push(name);
    s.sensitive ||= isSensitive(name);
    out.set(id, s);
  }
  const rank = (s: PlainSentence) => {
    const i = ORDER.indexOf(s.key);
    return i === -1 ? ORDER.length : i;
  };
  return [...out.values()].sort(
    (a, b) => Number(b.sensitive) - Number(a.sensitive) || rank(a) - rank(b),
  );
}
