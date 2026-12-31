import {
  parse,
  TYPE,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";

import type { StoredActivityParams } from "../types/activity";
import { translateActivity, type ActivityKey } from "./activity-text";

type Value = string | number;

// One way an English message can read: its regex, the args it captures, the values a branch fixed.
interface Variant {
  key: string;
  prefix: string;
  literal: number;
  regex: RegExp;
  groups: { name: string; number: boolean }[];
  fixed: Record<string, Value>;
}

interface Partial {
  source: string;
  literal: number;
  groups: Variant["groups"];
  fixed: Record<string, Value>;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function join(a: Partial, b: Partial): Partial {
  return {
    source: a.source + b.source,
    literal: a.literal + b.literal,
    groups: [...a.groups, ...b.groups],
    fixed: { ...a.fixed, ...b.fixed },
  };
}

function references(els: MessageFormatElement[], name: string): boolean {
  return els.some(
    (e) =>
      ("value" in e && e.value === name) ||
      ("options" in e &&
        Object.values(e.options).some((o) => references(o.value, name))),
  );
}

function expand(els: MessageFormatElement[], plural?: string): Partial[] {
  let out: Partial[] = [{ source: "", literal: 0, groups: [], fixed: {} }];
  for (const el of els) {
    let next: Partial[];
    if (el.type === TYPE.literal)
      next = [
        {
          source: escape(el.value),
          literal: el.value.length,
          groups: [],
          fixed: {},
        },
      ];
    else if (el.type === TYPE.pound)
      next = [
        {
          source: "([\\d,]+)",
          literal: 0,
          groups: [{ name: plural!, number: true }],
          fixed: {},
        },
      ];
    else if (el.type === TYPE.argument || el.type === TYPE.number)
      next = [
        {
          source: "(.+?)",
          literal: 0,
          groups: [{ name: el.value, number: false }],
          fixed: {},
        },
      ];
    else if (el.type === TYPE.plural)
      next = Object.entries(el.options).flatMap(([k, o]) =>
        expand(o.value, el.value).map((p) =>
          p.groups.some((g) => g.name === el.value)
            ? p
            : {
                ...p,
                fixed: {
                  ...p.fixed,
                  [el.value]: k.startsWith("=")
                    ? Number(k.slice(1))
                    : k === "one"
                      ? 1
                      : 2,
                },
              },
        ),
      );
    else if (el.type === TYPE.select)
      next = Object.entries(el.options).flatMap(([k, o]) =>
        expand(o.value, plural).map((p) =>
          k === "other" && references(o.value, el.value)
            ? p
            : { ...p, fixed: { ...p.fixed, [el.value]: k } },
        ),
      );
    else throw new Error(`activity messages carry no ${TYPE[el.type]}`);
    out = out.flatMap((a) => next.map((b) => join(a, b)));
  }
  return out;
}

/** Every way the English messages can read, most specific first. */
export function activityVariants(messages: Map<string, string>): Variant[] {
  const variants: Variant[] = [];
  for (const [key, message] of messages)
    for (const p of expand(parse(message))) {
      const prefix = /^((?:\\.|[^\\(])*)/.exec(p.source)![1];
      variants.push({
        key,
        prefix: prefix.replace(/\\(.)/g, "$1"),
        literal: p.literal,
        regex: new RegExp(`^${p.source}$`, "s"),
        groups: p.groups,
        fixed: p.fixed,
      });
    }
  return variants.sort((a, b) => b.literal - a.literal);
}

function* matchActivity(
  variants: Variant[],
  message: string,
): Generator<{ key: string; literal: number; params: StoredActivityParams }> {
  for (const v of variants) {
    if (!message.startsWith(v.prefix)) continue;
    const m = v.regex.exec(message);
    if (!m) continue;
    const params: StoredActivityParams = { ...v.fixed };
    let consistent = true;
    v.groups.forEach((g, i) => {
      const raw = m[i + 1];
      const value = g.number ? Number(raw.replaceAll(",", "")) : raw;
      if (g.name in params && params[g.name] !== value) consistent = false;
      params[g.name] = value;
    });
    if (consistent) yield { key: v.key, literal: v.literal, params };
  }
}

/** The most specific key that writes `message` again; null when none does or two tie. */
export function keyActivity(
  variants: Variant[],
  message: string,
  accept: (params: StoredActivityParams) => boolean = () => true,
  write = (key: string, params: StoredActivityParams) =>
    translateActivity("en", key as ActivityKey, params),
): { key: string; params: StoredActivityParams } | null {
  let found: {
    key: string;
    literal: number;
    params: StoredActivityParams;
  } | null = null;
  for (const m of matchActivity(variants, message)) {
    if (found && m.literal < found.literal) break;
    if (found?.key === m.key) continue;
    if (!accept(m.params)) continue;
    let english: string;
    try {
      english = write(m.key, m.params);
    } catch {
      continue;
    }
    if (english !== message) continue;
    if (found) return null;
    found = m;
  }
  return found && { key: found.key, params: found.params };
}
