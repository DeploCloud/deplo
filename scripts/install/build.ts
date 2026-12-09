import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Each installer stays ONE file at raw.githubusercontent.com/.../main/<file>, so it is built from its parts.
export const INSTALLERS: Record<string, string> = {
  "install.sh": "scripts/install/panel/install.sh",
  "install-agent.sh": "scripts/install/agent/install-agent.sh",
  "uninstall.sh": "scripts/install/uninstall/uninstall.sh",
};

const INCLUDE = /^# @include (scripts\/install\/\S+)$/gm;
const BANNER =
  "# Generated from scripts/install/: edit the parts there, then run `bun run gen:installers`.";

// A checkout with CRLF endings builds the same LF script a Linux one does.
function expand(path: string): string {
  const text = readFileSync(path, "utf8")
    .replaceAll("\r\n", "\n")
    .replace(INCLUDE, (_, part: string) => expand(part).replace(/\n$/, ""));
  // A line the pattern missed would ship as a comment, the part silently gone.
  const stray = text.match(/^#\s*@include\b.*$/m);
  if (stray) throw new Error(`${path}: unresolved "${stray[0]}"`);
  return text;
}

export function render(entry: string): string {
  const [shebang, ...rest] = expand(entry).split("\n");
  return [shebang, BANNER, ...rest].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [out, entry] of Object.entries(INSTALLERS))
    writeFileSync(out, render(entry), { mode: 0o755 });
}
