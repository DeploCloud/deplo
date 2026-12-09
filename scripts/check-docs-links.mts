import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { DOCS, docsUrl, type DocsTopic } from "../lib/docs";
import { DOCS_LOCALES, docsLocale } from "../lib/i18n/docs-locales";
import { DEFAULT_LOCALE, LOCALES } from "../lib/i18n/locales";

const clone = process.argv[2] ?? "../deplo-docs";
const root = join(clone, "content/docs");

if (!existsSync(root)) {
  console.error(`No docs clone at ${clone} - pass the path as an argument.`);
  process.exit(1);
}

const PUNCTUATION = /[ -⁯⸀-⹿\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g;

function slugify(heading: string) {
  return heading
    .replace(/`/g, "")
    .trim()
    .toLowerCase()
    .replace(PUNCTUATION, "")
    .replace(/\s/g, "-");
}

function walk(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (entry.endsWith(".mdx")) out.push(p);
  }
  return out;
}

function urlFor(file: string) {
  let p = relative(root, file).replace(/\.mdx$/, "");
  p = p
    .split("/")
    .filter((s) => !(s.startsWith("(") && s.endsWith(")")))
    .join("/");
  if (p.endsWith("/index")) p = p.slice(0, -"/index".length);
  return p === "index" ? "" : p;
}

function anchorsOf(file: string) {
  const seen = new Map<string, number>();
  const anchors = new Set<string>();
  let inFence = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const h = line.match(/^#{2,4}\s+(.+?)\s*$/);
    if (!h) continue;
    // Fumadocs' `## Heading [#custom-id]` sets the id outright.
    const custom = h[1].match(/\[#([^\]]+)\]$/);
    if (custom) {
      anchors.add(custom[1]);
      continue;
    }
    const base = slugify(h[1].replace(/\{#[^}]*\}$/, ""));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n > 0 ? `${base}-${n}` : base);
  }
  return anchors;
}

// A translation sits beside its page as `deploy.it.mdx`; "" is English.
const SUFFIX = new RegExp(
  `\\.(${LOCALES.filter((l) => l !== DEFAULT_LOCALE)
    .map((l) => l.toLowerCase())
    .join("|")})\\.mdx$`,
);
const pages = new Map<string, Map<string, Set<string>>>();
for (const file of walk(root)) {
  const lang = file.match(SUFFIX)?.[1] ?? "";
  if (!pages.has(lang)) pages.set(lang, new Map());
  pages.get(lang)!.set(urlFor(file.replace(SUFFIX, ".mdx")), anchorsOf(file));
}
const english = pages.get("") ?? new Map<string, Set<string>>();
const langs = ["", ...DOCS_LOCALES.flatMap((l) => docsLocale(l) ?? [])];

const problems: string[] = [];
for (const lang of langs) {
  const where = lang ? `${lang}: ` : "";
  for (const topic of Object.keys(DOCS) as DocsTopic[]) {
    const [path, anchor] = DOCS[topic].split("#");
    // A page not translated yet opens in English, so its anchors are the English ones.
    const anchors = pages.get(lang)?.get(path) ?? english.get(path);
    if (!anchors) {
      problems.push(`${where}${topic}: no page at /${path}`);
      continue;
    }
    if (anchor && !anchors.has(anchor))
      problems.push(`${where}${topic}: /${path} has no #${anchor}`);
  }
}

const total = Object.keys(DOCS).length;
if (problems.length) {
  for (const p of problems) console.error(`  ${p}`);
  console.error(`\n${problems.length} of ${total} topics are broken.`);
  process.exit(1);
}
console.log(
  `${total} topics ok in ${langs.length === 1 ? "English" : `${langs.length} languages`} (${english.size} pages in ${clone}).`,
);
console.log(`e.g. ${docsUrl("build.port")}`);
