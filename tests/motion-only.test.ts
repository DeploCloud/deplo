import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Every animation is motion/react: no GSAP, no CSS keyframes, no Tailwind or tw-animate classes.
const ALLOWED: Record<string, string> = {};

const SELF = join("tests", "motion-only.test.ts");

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (p === join("lib", "agent", "gen")) continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mts|css)$/.test(p) && p !== SELF) out.push(p);
  }
  return out;
}

const files = ["app", "components", "lib"].flatMap((d) => walk(d));
const offenders = (rule: RegExp, only = /./) =>
  files
    .filter((f) => only.test(f) && !(f.replaceAll("\\", "/") in ALLOWED))
    .filter((f) => rule.test(readFileSync(f, "utf8")))
    .map((f) => f.replaceAll("\\", "/"));

test("no other animation library is installed", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of ["gsap", "@gsap/react", "tw-animate-css", "framer-motion"])
    assert.equal(deps[name], undefined, name);
  assert.ok(deps.motion, "motion is the animation library");
});

test("nothing imports GSAP, tw-animate-css or framer-motion", () => {
  assert.deepEqual(
    offenders(/from ["'](gsap|@gsap\/react|framer-motion)["']|tw-animate-css/),
    [],
  );
});

test("no CSS keyframes or CSS animations", () => {
  assert.deepEqual(
    offenders(/@keyframes|\banimation(-name)?\s*:/, /\.css$/),
    [],
    "animate it with motion/react instead",
  );
});

test("no Tailwind animate- class", () => {
  assert.deepEqual(
    offenders(/(?<![\w-])animate-[a-z[]/),
    [],
    "use Spinner, PULSE, Ping or a motion component instead",
  );
});

test("ALLOWED names only files that still need it", () => {
  for (const f of Object.keys(ALLOWED))
    assert.ok(
      files.some((p) => p.replaceAll("\\", "/") === f),
      `${f} is gone`,
    );
});

test("a closing modal never keeps the page from the pointer", () => {
  const dialog = readFileSync("components/ui/dialog.tsx", "utf8");
  // Without the "!" Radix's inline pointer-events wins and the fade eats the next click.
  assert.match(dialog, /data-\[state=closed\]:pointer-events-none!/);
});
