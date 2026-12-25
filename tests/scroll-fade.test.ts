import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A row that scrolls sideways fades the edge it hides, never an item cut in half.
const SIDEWAYS = /\boverflow-x-(?:auto|scroll)\b/;
const FADES = /["']@\/components\/ui\/scroll-fade["']/;
// Inside a frame the box's own edge already says the content goes on.
const FRAMED: Record<string, string> = {
  "components/apps/settings/compose-args-panel.tsx": "a bordered box",
  "components/crons/cron-jobs-list.tsx": "a code box",
  "components/deplo-move/move-out-card.tsx": "a bordered code row",
  "components/members/members-manager.tsx": "a bordered table",
  "components/servers/server-workloads.tsx": "a bordered table",
  "components/settings/resources/resources-panel.tsx": "a bordered table",
  "components/settings/deplo-settings-panel/panel-address-card.tsx":
    "a bordered table",
  "components/settings/licenses-panel.tsx": "bordered tables",
  "components/settings/migrations/migration-tree/migration-tree.tsx":
    "a bordered tree",
  "components/settings/network-logs/network-log-results.tsx": "bordered tables",
  "components/settings/teams/teams-panel.tsx": "bordered tables",
  "components/settings/tokens/token-created.tsx": "a bordered code row",
  "components/settings/users-panel.tsx": "a bordered table",
  "components/storage/database-connection-settings.tsx": "a bordered code row",
  "components/ui/table.tsx": "the table's card",
};

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

const scrollers = [...walk("app"), ...walk("components")]
  .map((f) => f.replaceAll("\\", "/"))
  .filter(
    (f) =>
      f !== "components/ui/scroll-fade.tsx" &&
      SIDEWAYS.test(readFileSync(f, "utf8")),
  );

test("a row that scrolls sideways fades its edges, unless a frame shows them", () => {
  const cut = scrollers.filter(
    (f) => !FADES.test(readFileSync(f, "utf8")) && !(f in FRAMED),
  );
  assert.deepEqual(
    cut,
    [],
    "Use ScrollFade or useEdgeFade from components/ui/scroll-fade, or list a framed box in FRAMED with the reason.",
  );
});

test("FRAMED names only files that still scroll sideways", () => {
  for (const f of Object.keys(FRAMED))
    assert.ok(scrollers.includes(f), `${f} no longer scrolls sideways`);
});
