"use client";

import * as React from "react";
import { Code, Scale } from "lucide-react";
import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/shared/empty-state";
import { countBy } from "@/components/shared/facet-filtering";
import { useUrlFacets } from "@/components/shared/filter-facet";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { NpmIcon } from "@/components/shared/service-icons";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  SortableHead,
  useTableSort,
  type SortState,
} from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  NoMatchingPackagesArt,
  NoPackagesArt,
} from "@/components/art/settings";

/** One package, as scripts/third-party-notices.mjs writes it. */
export interface Notice {
  name: string;
  version: string;
  license: string;
  source: string;
  github: string | null;
  text: string;
}

const FACETS = ["license"] as const;

function LicensesToolbar({
  query,
  onQuery,
  options,
  counts,
  values,
  onChange,
}: {
  query: string;
  onQuery: (v: string) => void;
  options: { value: string; label: string }[];
  counts: Record<string, number>;
  values: string[];
  onChange: (v: string[]) => void;
}) {
  const t = useTranslations("platform.licenses");
  return (
    <ListToolbar
      query={query}
      onQuery={onQuery}
      placeholder={t("search")}
      facets={[
        {
          id: "license",
          label: t("license"),
          icon: Scale,
          options,
          counts,
          values,
          onChange,
          searchable: true,
          persistent: true,
        },
      ]}
    />
  );
}

const NOTICE_SORT = {
  name: (n: Notice) => n.name,
  version: (n: Notice) => n.version,
  license: (n: Notice) => n.license,
};
type NoticeColumn = keyof typeof NOTICE_SORT;

function LicensesHead({
  sort = null,
  onSort,
}: {
  sort?: SortState<NoticeColumn>;
  onSort?: (column: NoticeColumn) => void;
}) {
  const t = useTranslations("platform.licenses");
  const head = (column: NoticeColumn, label: string, className?: string) =>
    onSort ? (
      <SortableHead
        column={column}
        sort={sort}
        onSort={onSort}
        className={className}
      >
        {label}
      </SortableHead>
    ) : (
      <TableHead className={className}>{label}</TableHead>
    );
  return (
    <TableHeader>
      <TableRow>
        {head("name", t("package"))}
        {head("version", t("version"), "hidden sm:table-cell")}
        {head("license", t("license"))}
        <TableHead className="hidden text-right sm:table-cell">
          {t("source")}
        </TableHead>
      </TableRow>
    </TableHeader>
  );
}

// The name takes what the other columns leave and truncates, so the table never scrolls sideways.
const NAME_CELL = "w-full max-w-0 min-w-40";

// One option, so the facet draws as it will once loaded, not as an empty one.
const PLACEHOLDER_OPTIONS = [{ value: "", label: "" }];
// Enough rows to fill the About dialog, so the list never looks half loaded.
const SKELETON_PACKAGES = [
  "@scope/package",
  "package-name",
  "a-longer-package",
  "short",
  "@scope/another-one",
  "util-lib",
  "a-package-with-name",
  "tiny-pkg",
  "@org/plugin-thing",
  "parser",
  "some-helper-lib",
  "@scope/core",
];

export function LicensesPanelSkeleton() {
  return (
    <div className="space-y-4">
      <LicensesToolbar
        query=""
        onQuery={() => {}}
        options={PLACEHOLDER_OPTIONS}
        counts={{}}
        values={[]}
        onChange={() => {}}
      />
      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <LicensesHead />
          <TableBody>
            {SKELETON_PACKAGES.map((name) => (
              <TableRow key={name}>
                <TableCell className={NAME_CELL}>
                  <span className="font-medium">
                    <Bone>{name}</Bone>
                  </span>
                </TableCell>
                <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                  <Bone>1.0.0</Bone>
                </TableCell>
                <TableCell>
                  <Bone box>
                    <Badge variant="secondary">MIT</Badge>
                  </Bone>
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <div className="flex justify-end gap-1">
                    <Bone box>
                      <span className="block size-7" />
                    </Bone>
                    <Bone box>
                      <span className="block size-7" />
                    </Bone>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export function LicensesPanel({ notices }: { notices: Notice[] }) {
  const t = useTranslations("platform.licenses");
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = useUrlFacets(FACETS);
  const [selected, setSelected] = React.useState<Notice | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const counts = React.useMemo(
    () => countBy(notices, (n) => n.license),
    [notices],
  );
  const options = React.useMemo(
    () =>
      Object.keys(counts)
        .sort((a, b) => counts[b] - counts[a] || a.localeCompare(b))
        .map((value) => ({ value, label: value })),
    [counts],
  );

  const q = query.trim().toLowerCase();
  const shown = notices.filter(
    (n) =>
      n.name.toLowerCase().includes(q) &&
      (picked.license.length === 0 || picked.license.includes(n.license)),
  );
  const sorted = useTableSort(shown, NOTICE_SORT);

  function open(n: Notice) {
    setSelected(n);
    setSheetOpen(true);
  }

  if (notices.length === 0) {
    return (
      <EmptyState
        graphic={<NoPackagesArt />}
        title={t("empty")}
        description={t("emptyBody", { product: "Deplo" })}
      />
    );
  }

  return (
    <div className="space-y-4">
      <LicensesToolbar
        query={query}
        onQuery={setQuery}
        options={options}
        counts={counts}
        values={picked.license}
        onChange={(v) => setPicked("license", v)}
      />

      {shown.length === 0 ? (
        <EmptyState
          graphic={<NoMatchingPackagesArt />}
          title={t("noMatch")}
          description={t("noMatchBody")}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <LicensesHead sort={sorted.sort} onSort={sorted.toggle} />
            <TableBody>
              {sorted.rows.map((n) => (
                <TableRow
                  key={`${n.name}@${n.version}`}
                  className="cursor-pointer"
                  onClick={() => open(n)}
                >
                  <TableCell className={NAME_CELL}>
                    <button
                      type="button"
                      title={n.name}
                      className="block max-w-full cursor-pointer truncate text-left font-medium"
                    >
                      {n.name}
                    </button>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs text-muted-foreground sm:table-cell">
                    {n.version}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="max-w-48">
                      <span className="min-w-0 truncate">{n.license}</span>
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <div className="flex justify-end gap-1">
                      <SourceLinks notice={n} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 md:w-2xl md:max-w-[90vw]"
        >
          {selected && (
            <>
              <div className="space-y-1 border-b border-border p-4 pr-12">
                <SheetTitle className="break-all">{selected.name}</SheetTitle>
                <SheetDescription>
                  <span className="font-mono">{selected.version}</span>
                  {" · "}
                  {selected.license}
                </SheetDescription>
                <div className="flex gap-1 pt-2">
                  <SourceLinks notice={selected} labelled />
                </div>
              </div>
              <pre className="m-4 flex-1 overflow-auto rounded-xl border border-border bg-surface p-3 font-mono text-xs break-words whitespace-pre-wrap">
                {selected.text || t("noFile")}
              </pre>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SourceLinks({
  notice,
  labelled,
}: {
  notice: Notice;
  labelled?: boolean;
}) {
  const t = useTranslations("platform.licenses");
  const links = [
    notice.github
      ? { href: notice.github, label: "GitHub", icon: GitHubIcon }
      : /^https?:\/\//.test(notice.source)
        ? { href: notice.source, label: t("source"), icon: Code }
        : null,
    {
      href: `https://www.npmjs.com/package/${notice.name}/v/${notice.version}`,
      label: "npm",
      icon: NpmIcon,
    },
  ].filter((l) => l !== null);
  return links.map(({ href, label, icon: Icon }) => (
    <a
      key={label}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={labelled ? undefined : label}
      title={labelled ? undefined : label}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1.5 rounded-md p-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <Icon className="size-4" />
      {labelled && label}
    </a>
  ));
}
