import type {
  CompletionContext,
  CompletionResult,
  Completion,
} from "@codemirror/autocomplete";
import { splitForCompletion } from "@/lib/registry/image-ref";
import type { Formats } from "@/lib/i18n/format";

interface TagSuggestion {
  name: string;
  lastUpdated?: string;
}
interface NameSuggestion {
  name: string;
  official?: boolean;
  stars?: number;
}

const IMAGE_LINE = /^(\s*)image\s*:\s*(["']?)([^"'#]*)$/;

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal });
  if (!res.ok) return null;
  return res.json();
}

export function compactNumber(f: Formats, n: number): string {
  if (n >= 1_000_000) return `${f.fixed(n / 1_000_000, 1)}M`;
  if (n >= 1_000) return `${f.fixed(n / 1_000, 1)}k`;
  return String(n);
}

export async function imageCompletionSource(
  f: Formats,
  officialLabel: string,
  context: CompletionContext,
): Promise<CompletionResult | null> {
  const line = context.state.doc.lineAt(context.pos);
  const beforeCursor = line.text.slice(0, context.pos - line.from);

  const m = IMAGE_LINE.exec(beforeCursor);
  if (!m) return null;

  const value = m[3];
  const valueStart = line.from + (beforeCursor.length - value.length);
  if (!value.trim() && !context.explicit) return null;

  const { namePart, tagPart } = splitForCompletion(value);
  const ac = new AbortController();
  context.addEventListener?.("abort", () => ac.abort());
  const signal = ac.signal;

  try {
    if (tagPart !== null) {
      const filterParam = tagPart
        ? `&filter=${encodeURIComponent(tagPart)}`
        : "";
      const json = (await fetchJson(
        `/api/registry/images?action=tags&image=${encodeURIComponent(namePart)}${filterParam}`,
        signal,
      )) as { tags?: TagSuggestion[] } | null;
      const tags = json?.tags ?? [];
      if (tags.length === 0) return null;

      const tagFrom = valueStart + value.length - tagPart.length;
      const options: Completion[] = tags.slice(0, 60).map((t) => ({
        label: t.name,
        type: "constant",
        detail: t.lastUpdated ? f.timeAgoShort(t.lastUpdated) : undefined,
      }));
      // filter:false - the registry already matched the fragment, so prefix scoring must not hide a tag.
      return { from: tagFrom, options, filter: false };
    }

    if (namePart.length < 2) return null;
    const json = (await fetchJson(
      `/api/registry/images?action=search&q=${encodeURIComponent(namePart)}`,
      signal,
    )) as { results?: NameSuggestion[] } | null;
    const names = json?.results ?? [];
    if (names.length === 0) return null;

    const options: Completion[] = names.slice(0, 25).map((n) => ({
      label: n.name,
      apply: `${n.name}:`,
      type: "class",
      detail: n.official
        ? officialLabel
        : n.stars != null
          ? `★ ${compactNumber(f, n.stars)}`
          : undefined,
    }));
    return { from: valueStart, options, filter: false };
  } catch {
    return null;
  }
}
