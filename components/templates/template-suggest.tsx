"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Search, SearchX, TrendingUp } from "lucide-react";
import Link from "@/components/ui/link";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { LogoTile } from "@/components/templates/logo-tile";
import { rankMatches } from "@/components/templates/search-rank";
import type { StoreTemplate } from "@/components/templates/store-template";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";

const SHOWN = 5;

// Each size lines the rows' logo up under the field's icon and their text under its text.
const SIZES = {
  lg: {
    surface: "rounded-2xl",
    row: "gap-2.5 rounded-[10px] py-2 ps-2.5 pe-3",
    tile: 28,
    logo: 20,
    tileClass: "rounded-lg",
  },
  sm: {
    surface: "",
    row: "gap-1.5 rounded-md py-1.5 ps-0.5 pe-2.5",
    tile: 22,
    logo: 16,
    tileClass: "rounded-md",
  },
} as const;

export type SuggestInputProps = Pick<
  React.InputHTMLAttributes<HTMLInputElement>,
  | "role"
  | "aria-expanded"
  | "aria-controls"
  | "aria-activedescendant"
  | "aria-autocomplete"
  | "autoComplete"
  | "onFocus"
  | "onInput"
  | "onKeyDown"
>;

/** Live search under a field's form: the five best templates, then a row that opens every result. An empty field offers the popular searches. */
export function TemplateSuggest({
  templates,
  query,
  hrefFor,
  onSeeAll,
  popular = [],
  onPick,
  size = "lg",
  children,
}: {
  templates: StoreTemplate[];
  query: string;
  hrefFor: (slug: string) => string;
  onSeeAll: () => void;
  popular?: string[];
  onPick?: (search: string) => void;
  size?: keyof typeof SIZES;
  children: (input: SuggestInputProps) => React.ReactElement;
}) {
  const t = useTranslations("templates.search");
  const tr = useTranslations("templates");
  const router = useRouter();
  const id = React.useId();
  const anchor = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState({ q: "", i: -1 });
  const s = SIZES[size];

  const q = query.trim();
  const matches = React.useMemo(
    () => rankMatches(templates, q),
    [templates, q],
  );
  const shown = matches.slice(0, SHOWN);
  const more = matches.length > SHOWN;
  const terms = q || !onPick ? [] : popular;
  const options = q ? shown.length + (more ? 1 : 0) : terms.length;
  const index = active.q === q ? active.i : -1;
  const shownOpen = open && (q !== "" || terms.length > 0);
  const optionId = (i: number) => `${id}-${i}`;

  // The results are further down the page: a field left focused would reopen the list up here.
  const done = () => {
    setOpen(false);
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  };
  const seeAll = () => {
    done();
    onSeeAll();
  };
  const pick = (term: string) => {
    done();
    onPick?.(term);
  };

  // A move, not an enter: a list that opens under a still pointer keeps nothing picked, so Enter searches.
  const hover = (i: number) => () => {
    if (index !== i) setActive({ q, i });
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && shownOpen) {
      e.preventDefault();
      setOpen(false);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options) {
      e.preventDefault();
      setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      const from = index < 0 && step < 0 ? options : index;
      setActive({ q, i: (from + step + options) % options });
    } else if (e.key === "Enter" && shownOpen && index >= 0) {
      e.preventDefault();
      if (!q) pick(terms[index]);
      else if (index < shown.length) router.push(hrefFor(shown[index].slug));
      else seeAll();
    }
  };

  const slot = (icon: React.ReactNode) => (
    <span
      className="flex shrink-0 items-center justify-center text-muted-foreground"
      style={{ width: s.tile, height: s.tile }}
    >
      {icon}
    </span>
  );

  return (
    <Popover open={shownOpen} onOpenChange={setOpen}>
      {/* The field's form: a submit shows every result, so the list closes. */}
      <PopoverAnchor asChild ref={anchor} onSubmit={done}>
        {children({
          role: "combobox",
          "aria-expanded": shownOpen,
          "aria-controls": shownOpen ? id : undefined,
          "aria-activedescendant":
            shownOpen && index >= 0 ? optionId(index) : undefined,
          "aria-autocomplete": "list",
          autoComplete: "off",
          onFocus: () => setOpen(true),
          onInput: () => setOpen(true),
          onKeyDown,
        })}
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (anchor.current?.contains(e.target as Node)) e.preventDefault();
        }}
        className={cn(
          "w-[var(--radix-popover-trigger-width)] p-1.5",
          s.surface,
        )}
      >
        <div id={id} role="listbox" aria-label={q ? t("label") : t("popular")}>
          {terms.length > 0 && (
            <p className={cn("text-xs text-muted-foreground", s.row)}>
              {t("popular")}
            </p>
          )}
          {terms.map((term, i) => (
            <button
              key={term}
              type="button"
              id={optionId(i)}
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              onMouseMove={hover(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(term)}
              className={cn(
                "flex w-full cursor-pointer items-center text-start text-sm",
                s.row,
                i === index && "bg-accent",
              )}
            >
              {slot(<TrendingUp className="size-4" />)}
              <span className="truncate">{term}</span>
            </button>
          ))}
          {shown.map((tpl, i) => (
            <Link
              key={tpl.slug}
              id={optionId(i)}
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              href={hrefFor(tpl.slug)}
              onMouseMove={hover(i)}
              onMouseDown={(e) => e.preventDefault()}
              className={cn(
                "flex items-center",
                s.row,
                i === index && "bg-accent",
              )}
            >
              <LogoTile
                src={tpl.logo}
                accent={tpl.accent}
                size={s.tile}
                logoSize={s.logo}
                className={s.tileClass}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {tpl.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {tpl.shortDescription}
                </span>
              </span>
            </Link>
          ))}
          {more && (
            <>
              <div aria-hidden className="-mx-1.5 my-1.5 h-px bg-border" />
              <button
                type="button"
                id={optionId(SHOWN)}
                role="option"
                aria-selected={index === SHOWN}
                tabIndex={-1}
                onMouseMove={hover(SHOWN)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={seeAll}
                className={cn(
                  "flex w-full cursor-pointer items-center text-start text-sm",
                  s.row,
                  index === SHOWN && "bg-accent",
                )}
              >
                {slot(<Search className="size-4" />)}
                <span className="flex-1">
                  {t("seeAll", { count: matches.length })}
                </span>
                <ArrowRight className="size-4 text-muted-foreground" />
              </button>
            </>
          )}
          {q && !shown.length && (
            <p className={cn("flex items-center text-sm", s.row)}>
              {slot(<SearchX className="size-4" />)}
              <span className="text-muted-foreground">
                {tr("noMatch.title")}
              </span>
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
