"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Container, Check, X, Star, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { motion } from "motion/react";
import { MENU_SURFACE } from "@/components/ui/menu-styles";
import { POP } from "@/components/motion/presets";
import { cn } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";
import { compactNumber } from "@/components/apps/compose-image-complete";
import { Spinner } from "@/components/ui/spinner";

interface NameSuggestion {
  name: string;
  description?: string;
  official?: boolean;
  stars?: number;
}
interface TagSuggestion {
  name: string;
  lastUpdated?: string;
}
type Suggestion =
  | { kind: "name"; value: string; data: NameSuggestion }
  | { kind: "tag"; value: string; data: TagSuggestion };

type Existence = "exists" | "absent" | "private" | "unknown";

function splitForCompletion(input: string): {
  namePart: string;
  tagPart: string | null;
} {
  const noDigest = input.split("@")[0];
  const firstSlash = noDigest.indexOf("/");
  const lastSlash = noDigest.lastIndexOf("/");
  const colon = noDigest.lastIndexOf(":");
  const isHostPortColon =
    colon !== -1 && firstSlash !== -1 && colon < firstSlash;
  if (colon > lastSlash && !isHostPortColon) {
    return {
      namePart: noDigest.slice(0, colon),
      tagPart: noDigest.slice(colon + 1),
    };
  }
  return { namePart: noDigest, tagPart: null };
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export interface ImageInputProps {
  value: string;
  onChange: (value: string) => void;
  onPort?: (port: number | null) => void;
  placeholder?: string;
  id?: string;
  className?: string;
}

export function ImageInput({
  value,
  onChange,
  onPort,
  placeholder = "ghcr.io/acme/app:latest",
  id,
  className,
}: ImageInputProps) {
  const t = useTranslations("app.image");
  const f = useFormats();
  const [open, setOpen] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<Suggestion[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);
  const [existence, setExistence] = React.useState<
    Existence | "checking" | null
  >(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const onPortRef = React.useRef(onPort);
  React.useEffect(() => {
    onPortRef.current = onPort;
  }, [onPort]);

  const debouncedValue = useDebounced(value, 280);
  const mode = React.useMemo<"name" | "tag">(
    () => (splitForCompletion(value).tagPart !== null ? "tag" : "name"),
    [value],
  );

  React.useEffect(() => {
    const raw = debouncedValue.trim();
    const { namePart, tagPart } = splitForCompletion(raw);
    const controller = new AbortController();

    async function run() {
      if (!raw) {
        setSuggestions([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        if (tagPart !== null) {
          const filterParam = tagPart
            ? `&filter=${encodeURIComponent(tagPart)}`
            : "";
          const res = await fetch(
            `/api/registry/images?action=tags&image=${encodeURIComponent(namePart)}${filterParam}`,
            { signal: controller.signal },
          );
          const json = await res.json();
          const tags: TagSuggestion[] = json.tags ?? [];
          const shown = tags.slice(0, 50);
          setSuggestions(
            shown.map((t) => ({
              kind: "tag",
              value: `${namePart}:${t.name}`,
              data: t,
            })),
          );
          // The tag as typed, when it exists: Enter must not swap it for its neighbour.
          setHighlight(
            Math.max(
              0,
              shown.findIndex((t) => t.name === tagPart),
            ),
          );
        } else {
          const res = await fetch(
            `/api/registry/images?action=search&q=${encodeURIComponent(namePart)}`,
            { signal: controller.signal },
          );
          const json = await res.json();
          const names: NameSuggestion[] = json.results ?? [];
          setSuggestions(
            names.map((n) => ({ kind: "name", value: n.name, data: n })),
          );
          setHighlight(0);
        }
      } catch {
      } finally {
        // An aborted search leaves the spinner to the one that replaced it.
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    run();
    return () => controller.abort();
  }, [debouncedValue]);

  React.useEffect(() => {
    const raw = debouncedValue.trim();
    const { tagPart } = splitForCompletion(raw);
    const checkable =
      raw && !((tagPart === null && !raw.includes("@")) || tagPart === "");
    const controller = new AbortController();

    async function validate() {
      if (!checkable) {
        setExistence(null);
        return;
      }
      setExistence("checking");
      try {
        const res = await fetch(
          `/api/registry/images?action=exists&image=${encodeURIComponent(raw)}`,
          { signal: controller.signal },
        );
        const json = await res.json();
        setExistence((json.status as Existence) ?? "unknown");
        onPortRef.current?.(typeof json.port === "number" ? json.port : null);
      } catch {
        if (!controller.signal.aborted) setExistence("unknown");
      }
    }
    validate();
    return () => controller.abort();
  }, [debouncedValue]);

  React.useEffect(() => {
    function onClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  function choose(s: Suggestion) {
    if (s.kind === "name") {
      onChange(`${s.value}:`);
      setOpen(true);
    } else {
      onChange(s.value);
      setOpen(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => (h + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (h - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter") {
      // The list still answers an older text.
      if (loading || value !== debouncedValue) return;
      e.preventDefault();
      choose(suggestions[highlight]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative"
      onBlur={(e) => {
        // Tab to the next field; a click has its own listener, and dragging the list's scrollbar must not close it.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
    >
      <Container className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        id={id}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        className={cn("pr-9 pl-9 font-mono text-sm", className)}
      />
      <StatusBadge state={loading ? "checking" : existence} />

      {open &&
        (suggestions.length > 0 || loading || value.trim().length >= 2) && (
          <motion.div
            data-state="open"
            className={cn(
              "absolute z-50 mt-1 w-full origin-top overflow-hidden",
              MENU_SURFACE,
              "p-0",
            )}
            initial={POP.initial}
            animate={POP.animate}
            transition={POP.transition}
          >
            {loading && (
              <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-muted-foreground">
                <Spinner className="size-3.5" />
                {mode === "tag" ? t("searchingTags") : t("searchingRegistry")}
              </div>
            )}
            {!loading && suggestions.length === 0 && (
              <div className="px-3.5 py-3 text-xs text-muted-foreground">
                {mode === "tag" ? t("noTags") : t("noMatches")}
              </div>
            )}
            {suggestions.length > 0 && (
              <ul className="max-h-72 overflow-auto p-1">
                {suggestions.map((s, i) => (
                  <li key={`${s.kind}:${s.value}`}>
                    <button
                      type="button"
                      onMouseEnter={() => setHighlight(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        choose(s);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2.5 rounded-md px-2.5 py-2 text-left text-sm",
                        i === highlight
                          ? "bg-accent"
                          : "hover:bg-surface-strong",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono text-xs">
                          {s.data.name}
                        </span>
                        {s.kind === "name" && s.data.official && (
                          <span className="shrink-0 rounded-sm bg-primary-wash-strong px-1.5 text-[10px] font-medium text-primary">
                            {t("official")}
                          </span>
                        )}
                      </span>
                      {s.kind === "name" && s.data.stars != null && (
                        <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
                          <Star className="size-3" />
                          {compactNumber(f, s.data.stars)}
                        </span>
                      )}
                      {s.kind === "tag" && s.data.lastUpdated && (
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {f.timeAgoShort(s.data.lastUpdated)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
    </div>
  );
}

function StatusBadge({ state }: { state: Existence | "checking" | null }) {
  if (!state) return null;
  const base =
    "pointer-events-none absolute right-3 top-1/2 z-10 -translate-y-1/2";
  if (state === "checking") {
    return <Spinner className={cn(base, "size-4 text-muted-foreground")} />;
  }
  if (state === "exists") {
    return <Check className={cn(base, "size-4 text-[var(--success)]")} />;
  }
  if (state === "private") {
    return <Lock className={cn(base, "size-4 text-muted-foreground")} />;
  }
  if (state === "absent") {
    return <X className={cn(base, "size-4 text-destructive")} />;
  }
  return null;
}
