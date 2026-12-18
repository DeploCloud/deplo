"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  TemplateSuggest,
  type SuggestInputProps,
} from "@/components/templates/template-suggest";
import type { StoreTemplate } from "@/components/templates/store-template";
import {
  templateHref,
  templatesHref,
  type OverviewPlacement,
} from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export function TemplateSearchField({
  value,
  onChange,
  className,
  inputProps,
}: {
  value: string;
  onChange: (next: string) => void;
  className?: string;
  inputProps?: SuggestInputProps;
}) {
  const t = useTranslations("templates.search");
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        {...inputProps}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("label")}
        aria-label={t("label")}
        enterKeyHint="search"
        className="h-9 ps-9"
      />
    </div>
  );
}

/** The search of every template page: typing only suggests, Enter opens the results. */
export function TemplateSearch({
  templates,
  popular,
  placement,
  value,
  onChange,
  onSearch,
  className,
}: {
  templates: StoreTemplate[];
  popular: string[];
  placement: OverviewPlacement | null;
  value: string;
  onChange: (next: string) => void;
  onSearch: (query: string) => void;
  className?: string;
}) {
  return (
    <TemplateSuggest
      templates={templates}
      query={value}
      hrefFor={(slug) => templateHref(slug, placement)}
      onSeeAll={() => onSearch(value)}
      popular={popular}
      onPick={onSearch}
      size="sm"
    >
      {(suggest) => (
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(value);
          }}
          className={cn("min-w-0", className)}
        >
          <TemplateSearchField
            value={value}
            onChange={onChange}
            inputProps={suggest}
          />
        </form>
      )}
    </TemplateSuggest>
  );
}

/** The results page for a search, keeping the Overview placement it came from. */
export function templateSearchHref(
  placement: OverviewPlacement | null,
  query: string,
) {
  const [path, qs] = templatesHref(placement).split("?");
  const params = new URLSearchParams(qs);
  if (query) params.set("q", query);
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

/** The search on a template's own page: the same suggestions, and Enter goes to the results. */
export function TemplateSearchLink({
  templates,
  popular,
  placement,
  className,
}: {
  templates: StoreTemplate[];
  popular: string[];
  placement: OverviewPlacement | null;
  className?: string;
}) {
  const router = useRouter();
  const [q, setQ] = React.useState("");
  return (
    <TemplateSearch
      templates={templates}
      popular={popular}
      placement={placement}
      value={q}
      onChange={setQ}
      onSearch={(query) => {
        setQ(query);
        if (query.trim())
          router.push(templateSearchHref(placement, query.trim()));
      }}
      className={className}
    />
  );
}
