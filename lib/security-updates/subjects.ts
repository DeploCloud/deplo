import type { createTranslator } from "next-intl";

import type { Messages } from "../i18n/catalog";
import type { DatabaseType } from "../types/database";

// securityUpdates.subjects, from useTranslations or createTranslator.
export type SubjectWords = ReturnType<
  typeof createTranslator<Messages, "securityUpdates.subjects">
>;

export interface SecurityCount {
  count: number;
  exploited: number;
}

type LogoTone = "dark" | "light" | null;

// An app or database with security updates to apply, as the Overview and the topbar list it.
export interface SecuritySubject extends SecurityCount {
  kind: "app" | "database";
  id: string;
  name: string;
  // The app's slug for its link; null for a database.
  slug: string | null;
  logo: string | null;
  logoTone: LogoTone;
  databaseType: DatabaseType | null;
}

export function securitySubjects(
  apps: {
    id: string;
    name: string;
    slug: string;
    logo: string | null;
    logoTone: LogoTone;
    securityUpdates?: SecurityCount;
  }[],
  databases: {
    id: string;
    name: string;
    type: DatabaseType;
    logo: string | null;
  }[],
  databaseCounts: ReadonlyMap<string, SecurityCount>,
): SecuritySubject[] {
  const out: SecuritySubject[] = [];
  for (const a of apps)
    if (a.securityUpdates?.count)
      out.push({
        kind: "app",
        id: a.id,
        name: a.name,
        slug: a.slug,
        logo: a.logo,
        logoTone: a.logoTone,
        databaseType: null,
        ...a.securityUpdates,
      });
  for (const d of databases) {
    const c = databaseCounts.get(d.id);
    if (c?.count)
      out.push({
        kind: "database",
        id: d.id,
        name: d.name,
        slug: null,
        logo: d.logo,
        logoTone: null,
        databaseType: d.type,
        ...c,
      });
  }
  return out.sort(
    (a, b) =>
      b.exploited - a.exploited ||
      b.count - a.count ||
      a.name.localeCompare(b.name),
  );
}

export function subjectHref(
  s: Pick<SecuritySubject, "kind" | "id" | "slug">,
): string {
  return s.kind === "app" ? `/apps/${s.slug}` : `/storage/databases/${s.id}`;
}

// What the topbar notice was dismissed for: any new subject or count brings it back.
export function alertFingerprint(subjects: SecuritySubject[]): string {
  return subjects
    .map((s) => `${s.kind}:${s.id}:${s.count}:${s.exploited}`)
    .sort()
    .join("|");
}

export function subjectsTitle(
  t: SubjectWords,
  subjects: SecuritySubject[],
): string {
  const apps = subjects.filter((s) => s.kind === "app").length;
  const databases = subjects.length - apps;
  if (apps && databases) return t("both", { apps, databases });
  return apps
    ? t("apps", { count: apps })
    : t("databases", { count: databases });
}

export function exploitedLine(
  t: SubjectWords,
  subjects: SecuritySubject[],
): string | null {
  const count = subjects.filter((s) => s.exploited > 0).length;
  return count === 0 ? null : t("exploited", { count });
}
