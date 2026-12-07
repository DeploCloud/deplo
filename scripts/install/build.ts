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

function expand(path: string): string {
  return readFileSync(path, "utf8").replace(INCLUDE, (_, part: string) =>
    expand(part).replace(/\n$/, ""),
  );
}

export function render(entry: string): string {
  const [shebang, ...rest] = expand(entry).split("\n");
  return [shebang, BANNER, ...rest].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [out, entry] of Object.entries(INSTALLERS))
    writeFileSync(out, render(entry), { mode: 0o755 });
}
