import { createTranslator } from "next-intl";

import { RAW } from "./catalog";
import { LOCALES, type Locale } from "./locales";

export type Tree = { [key: string]: string | Tree };

export function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of leaves(v, key)) out.set(kk, vv);
  }
  return out;
}

// Arguments and tags of an ICU message, reading inside plural and select branches.
export function parse(message: string): {
  args: Map<string, string>;
  tags: Set<string>;
} {
  const args = new Map<string, string>();
  const tags = new Set<string>();
  let i = 0;
  const text = (nested: boolean): void => {
    while (i < message.length) {
      const c = message[i];
      if (c === "'" && /['{}<]/.test(message[i + 1] ?? "")) {
        const end =
          message[i + 1] === "'" ? i + 1 : message.indexOf("'", i + 1);
        i = end < 0 ? message.length : end + 1;
      } else if (c === "<" && /^<\/?[A-Za-z]\w*>/.test(message.slice(i))) {
        const tag = /^<\/?([A-Za-z]\w*)>/.exec(message.slice(i))!;
        tags.add(tag[1]);
        i += tag[0].length;
      } else if (c === "{") {
        i++;
        argument();
      } else if (c === "}" && nested) {
        i++;
        return;
      } else i++;
    }
  };
  const argument = (): void => {
    const head = /^\s*(\w+)\s*(?:,\s*(\w+)\s*)?/.exec(message.slice(i))!;
    i += head[0].length;
    const type = head[2] ?? "";
    args.set(head[1], type);
    if (/^(plural|select|selectordinal)$/.test(type)) {
      while (i < message.length && message[i] !== "}") {
        if (message[i] === "{") {
          i++;
          text(true);
        } else i++;
      }
    } else while (i < message.length && message[i] !== "}") i++;
    i++;
  };
  text(false);
  return { args, tags };
}

export function sampleValues(message: string): Record<string, unknown> {
  const { args, tags } = parse(message);
  const values: Record<string, unknown> = {};
  for (const [name, type] of args)
    values[name] = /^(plural|selectordinal|number)$/.test(type)
      ? 2
      : /^(date|time)$/.test(type)
        ? new Date(0)
        : type === "select"
          ? "other"
          : name === "brand"
            ? "Deplo"
            : "x";
  for (const tag of tags) values[tag] = (chunks: string) => chunks;
  return values;
}

const rendered = new Map<Locale, Map<string, string>>();

// What a reader sees for each key, tags dropped and arguments filled with samples.
export function plainMessages(locale: Locale): Map<string, string> {
  let out = rendered.get(locale);
  if (out) return out;
  out = new Map();
  const t = createTranslator({
    locale,
    messages: RAW[locale] as never,
    onError: () => {},
  }) as unknown as {
    markup: (k: string, v: unknown) => string;
  };
  for (const [key, message] of leaves(RAW[locale]))
    out.set(key, t.markup(key, sampleValues(message)));
  rendered.set(locale, out);
  return out;
}

// Full keys the source reads from `at` on: `t("title")`, `t.rich("x")`, `userError("y")`,
// each `t` bound by its nearest `useTranslations(ns)` / `getTranslations(ns)` above. A template
// key counts as every key under its static prefix.
export function keysIn(src: string, at = 0, slice = src.slice(at)): string[] {
  const all = leaves(RAW.en);
  const bound = [
    ...src.matchAll(
      /\b(\w+)\s*=\s*(?:useTranslations|(?:await\s+)?getTranslations)\(\s*"([^"]+)"\s*\)/g,
    ),
  ];
  const keys: string[] = [];
  for (const m of slice.matchAll(
    /\b(\w+)(?:\.(?:rich|markup|raw))?\(\s*(["'`])((?:(?!\2)[^\\$]|\\.)*)(\$\{)?/g,
  )) {
    const ns =
      m[1] === "userError"
        ? "errors"
        : bound.findLast((b) => b[1] === m[1] && b.index < at + m.index)?.[2];
    if (!ns) continue;
    const key = `${ns}.${m[3]}`;
    if (!m[4]) keys.push(key);
    else for (const k of all.keys()) if (k.startsWith(key)) keys.push(k);
  }
  return keys;
}

export { LOCALES, RAW };
