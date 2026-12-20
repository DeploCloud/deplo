// Install check 6 (extension-package.md §5): what `static/` may hold, by name and by content.
export const STATIC_TYPES = new Set([
  "png",
  "webp",
  "jpg",
  "jpeg",
  "svg",
  "woff2",
  "json",
]);

const startsWith = (b: Uint8Array, sig: number[], at = 0) =>
  sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function text(b: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
}

// The root element after any XML declaration, comments and doctype; a scan, not a regex, so it stays linear.
function svgRoot(s: string): boolean {
  let i = 0;
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    const close = s.startsWith("<?", i)
      ? "?>"
      : s.startsWith("<!--", i)
        ? "-->"
        : s.slice(i, i + 9).toUpperCase() === "<!DOCTYPE"
          ? ">"
          : null;
    if (!close) break;
    const end = s.indexOf(close, i + 2);
    if (end < 0) return false;
    i = end + close.length;
  }
  return /^<svg[\s>/]/i.test(s.slice(i, i + 5));
}

const CONTENT: Record<string, (b: Uint8Array) => boolean> = {
  png: (b) => startsWith(b, [0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a]),
  jpg: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  jpeg: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  webp: (b) => startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8),
  woff2: (b) => startsWith(b, ascii("wOF2")),
  svg: (b) => svgRoot(text(b)?.replace(/^\uFEFF/, "") ?? ""),
  json: (b) => {
    const s = text(b);
    if (s === null) return false;
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  },
};

export const extensionOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export type StaticRefusal = {
  path: string;
  problem: "type" | "content";
  type: string;
};

/** The first file of `static/` whose name is not an allowed type, or whose bytes are not that type. */
export function checkStaticFiles(
  contents: ReadonlyMap<string, Uint8Array>,
): StaticRefusal | null {
  for (const [path, bytes] of contents) {
    if (!path.startsWith("static/")) continue;
    const type = extensionOf(path);
    if (!STATIC_TYPES.has(type)) return { path, problem: "type", type };
    if (!CONTENT[type](bytes)) return { path, problem: "content", type };
  }
  return null;
}
