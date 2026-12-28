import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A plain DialogContent animates its height itself; a selfManaged one has to say how it does.
const ANIMATES = /\b(AnimatedHeight|SlidingPanels)\b/;
const OWN_HEIGHT: Record<string, string> = {
  "components/settings/notifications-panel.tsx": "its alert groups animate",
  "components/settings/migrations/migration-console.tsx": "fixed height",
  "components/settings/deplo-about-dialog.tsx": "its accordion animates",
  "components/command-palette/command-palette/palette-dialog.tsx":
    "its list animates its own height",
  "components/env/shared-var-wizard/dialog.tsx": "the wizard body animates",
  "components/extensions/slot-dialog.tsx": "fixed height",
};

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const tsx = [...walk("app"), ...walk("components")];
const selfManaged = tsx.filter(
  (f) =>
    f !== join("components", "ui", "dialog.tsx") &&
    /\bselfManaged\b/.test(readFileSync(f, "utf8")),
);

test("every self-managed dialog grows smoothly or has a height of its own", () => {
  const jumpy = selfManaged.filter(
    (f) =>
      !ANIMATES.test(readFileSync(f, "utf8")) &&
      !(f.replaceAll("\\", "/") in OWN_HEIGHT),
  );
  assert.deepEqual(
    jumpy,
    [],
    "Wrap the part that changes in <AnimatedHeight>, or list the file in OWN_HEIGHT with the reason.",
  );
});

test("OWN_HEIGHT names only self-managed dialogs that still exist", () => {
  for (const f of Object.keys(OWN_HEIGHT)) {
    assert.ok(existsSync(f), `${f} is gone`);
    assert.ok(selfManaged.includes(f), `${f} is no longer selfManaged`);
  }
});

// A row, card or field that opens in place grows with Collapse or AnimatedHeight, never a bare `hidden`.
const HIDDEN_TOGGLE = /<[a-z][\w-]*\b[^<>]*?\shidden=\{/;
const HIDDEN_OK: Record<string, string> = {
  "components/settings/migrations/migration-wizard/connect-step.tsx":
    "inside the wizard's AnimatedHeight",
};

test("nothing on a page opens or closes with a bare hidden attribute", () => {
  const jumpy = tsx.filter(
    (f) =>
      HIDDEN_TOGGLE.test(readFileSync(f, "utf8")) &&
      !(f.replaceAll("\\", "/") in HIDDEN_OK),
  );
  assert.deepEqual(
    jumpy,
    [],
    "Wrap it in <Collapse open={...}> (components/shared/collapse.tsx), or list the file in HIDDEN_OK with the reason.",
  );
});

test("HIDDEN_OK names only files that still toggle hidden", () => {
  for (const f of Object.keys(HIDDEN_OK))
    assert.ok(
      HIDDEN_TOGGLE.test(readFileSync(f, "utf8")),
      `${f} no longer does`,
    );
});

// The primitives every rule above relies on: motion measures "auto", so nothing jumps.
test("the height primitives animate with motion", () => {
  for (const f of [
    "components/shared/collapse.tsx",
    "components/shared/animated-height.tsx",
    "components/shared/sliding-panels.tsx",
  ]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /from "motion\/react"/, f);
    assert.doesNotMatch(src, /transition-\[|grid-template-rows/, f);
  }
});
