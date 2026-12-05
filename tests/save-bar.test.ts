import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// A page saves through the shared bar; only a dialog keeps a Save of its own.
const SAVE_LABEL = />\s*Save(?: changes)?\s*<|"Save(?: changes)?"/;
const DIALOG = /<(Dialog|DialogContent|Sheet|SheetContent|ConfirmAction)\b/;
const OWN_SAVE: Record<string, string> = {
  "components/shared/save-bar/save-bar.tsx": "the bar itself",
  "components/settings/user-account-settings/account-editor.tsx":
    "the body of EditUserDialog",
  "components/settings/migrations/install-step/machine-row.tsx":
    "a step of the migration wizard",
  "components/env/shared-var-wizard/wizard-body.tsx": "a wizard",
  "components/env/env-manager-rows.tsx":
    "filling a name .env.example asks for creates the variable",
  "components/env/env-drafts.tsx":
    "Enter on a closed draft, screen readers only",
};

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}

test("a page never renders a Save button of its own", () => {
  const offenders = [...walk("app"), ...walk("components")]
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => {
      const src = readFileSync(f, "utf8");
      return SAVE_LABEL.test(src) && !DIALOG.test(src) && !(f in OWN_SAVE);
    });
  assert.deepEqual(
    offenders,
    [],
    "Register the section with useSaveBarSection / useSavedDraft instead (DeploCloud/internal agents/ui-design.md).",
  );
});
