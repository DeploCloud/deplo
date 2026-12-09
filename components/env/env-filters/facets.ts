import type * as React from "react";
import { Clock, KeyRound, Share2, UserRound } from "lucide-react";
import type { useTranslations } from "next-intl";
import type { VarAuthor } from "@/lib/types/identity";
import { timestamp } from "./filtering";
import {
  FACET_NONE,
  type EnvFacet,
  type FacetOption,
  type FilterableVar,
  type SourceRow,
  type TypedVar,
} from "./types";

type EnvWords = ReturnType<typeof useTranslations<"env">>;

function authorLabel(author: VarAuthor): string {
  return author.name.trim() || author.username;
}

export function lastEditor(row: FilterableVar): VarAuthor | null {
  return row.updatedBy ?? row.createdBy ?? null;
}

export function typeFacet<T extends TypedVar>(
  rows: T[],
  t: EnvWords,
): EnvFacet<T> {
  const seen = new Set(rows.map((r) => r.type));
  return {
    id: "type",
    label: t("facets.type"),
    allLabel: t("facets.allTypes"),
    icon: KeyRound,
    info: t("facets.typeInfo"),
    docs: "env.types",
    options: (["plain", "secret"] as const)
      .filter((type) => seen.has(type))
      .map((type) => ({ value: type, label: t(`fields.${type}`) })),
    match: (row, value) => row.type === value,
  };
}

function authorFacet<T extends FilterableVar>(spec: {
  rows: T[];
  id: string;
  label: string;
  info: React.ReactNode;
  pick: (row: T) => VarAuthor | null;
  persistent?: boolean;
  t: EnvWords;
}): EnvFacet<T> {
  const { rows, pick } = spec;
  const byId = new Map<string, VarAuthor>();
  let anonymous = false;
  for (const row of rows) {
    const author = pick(row);
    if (author) {
      if (!byId.has(author.id)) byId.set(author.id, author);
    } else {
      anonymous = true;
    }
  }
  const options: FacetOption[] = [
    ...[...byId.values()]
      .sort((a, b) => authorLabel(a).localeCompare(authorLabel(b)))
      .map((a) => ({
        value: a.id,
        label: authorLabel(a),
        hint: a.name.trim() ? `@${a.username}` : undefined,
        author: a,
      })),
    ...(anonymous
      ? [{ value: FACET_NONE, label: spec.t("facets.unknown") }]
      : []),
  ];
  return {
    id: spec.id,
    label: spec.label,
    allLabel: spec.t("facets.anyone"),
    icon: UserRound,
    persistent: spec.persistent ?? true,
    searchable: true,
    info: spec.info,
    options,
    match: (row, value) =>
      value === FACET_NONE ? pick(row) == null : pick(row)?.id === value,
  };
}

type AuthorNoun = "variable" | "credential";

export function editorFacet<T extends FilterableVar>(
  rows: T[],
  t: EnvWords,
  noun: AuthorNoun = "variable",
): EnvFacet<T> {
  return authorFacet({
    rows,
    id: "editor",
    label: t("facets.modifiedBy"),
    pick: lastEditor,
    info: t("facets.editorInfo", { noun }),
    t,
  });
}

export function creatorFacet<T extends FilterableVar>(
  rows: T[],
  t: EnvWords,
  noun: AuthorNoun = "variable",
): EnvFacet<T> {
  return authorFacet({
    rows,
    id: "creator",
    label: t("facets.addedBy"),
    pick: (row) => row.createdBy ?? null,
    info: t("facets.creatorInfo", { noun }),
    persistent: false,
    t,
  });
}

const DAY = 86_400_000;
const WINDOWS = [
  { value: "24h", label: "last24h", within: DAY },
  { value: "7d", label: "last7d", within: 7 * DAY },
  { value: "30d", label: "last30d", within: 30 * DAY },
] as const;

export function updatedFacet<T extends FilterableVar>(
  t: EnvWords,
): EnvFacet<T> {
  const now = Date.now();
  return {
    id: "updated",
    label: t("facets.updated"),
    allLabel: t("facets.anyTime"),
    icon: Clock,
    options: [
      ...WINDOWS.map((w) => ({
        value: w.value,
        label: t(`facets.${w.label}`),
      })),
      { value: "older", label: t("facets.older") },
    ],
    match: (row, value) => {
      const age = now - timestamp(row.updatedAt);
      const window = WINDOWS.find((w) => w.value === value);
      return window ? age <= window.within : age > 30 * DAY;
    },
  };
}

export function sourceFacet<T extends FilterableVar & SourceRow>(
  rows: T[],
  t: EnvWords,
): EnvFacet<T> {
  const options: FacetOption[] = [
    ...(rows.some((r) => r.kind === "standalone")
      ? [{ value: "standalone", label: t("fields.standalone") }]
      : []),
    ...(rows.some((r) => r.kind === "shared")
      ? [{ value: "shared", label: t("fields.shared") }]
      : []),
  ];
  return {
    id: "source",
    label: t("facets.source"),
    allLabel: t("facets.allSources"),
    icon: Share2,
    info: t("facets.sourceInfo"),
    docs: "env.shared",
    options,
    match: (row, value) => row.kind === value,
  };
}
