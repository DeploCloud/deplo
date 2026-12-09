import type { createTranslator } from "next-intl";

import type { Messages } from "@/lib/i18n/catalog";
import type { FixKind } from "@/lib/security-updates/fix-kind";

// securityUpdates.fix, from useTranslations or createTranslator.
export type FixWords = ReturnType<
  typeof createTranslator<Messages, "securityUpdates.fix">
>;

export interface FixLineInput {
  fix: FixKind;
  ecosystem: string;
  packageName: string;
  installedVersion: string;
  fixedVersion: string | null;
  // The version the image would move to; null for a newer build of the same one.
  newerTag: string | null;
  // The newer build or version could not be read.
  newerUnreadable: boolean;
  // How many advisories an image's update closes.
  flaws: number;
  // Who pulls the package in, parent first; [] when direct or unknown.
  via: string[];
  // Named in the app's package.json; null when Deplo cannot tell.
  direct: boolean | null;
}

// A new major version, or a new minor on 0.x: an override there can break whoever pulls it in.
export function breakingBump(from: string, to: string | null): boolean {
  const parse = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  if (!to) return false;
  const [a, b] = [parse(from), parse(to)];
  if (!Number.isInteger(a[0]) || !Number.isInteger(b[0])) return false;
  return a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1]);
}

function codeLine(t: FixWords, u: FixLineInput): string {
  const pkg = u.packageName;
  const version = u.fixedVersion ?? "";
  const breaking = breakingBump(u.installedVersion, u.fixedVersion);
  if (u.via.length)
    return breaking
      ? t("codeUpdateParent", { parent: u.via.at(-1) ?? "", pkg })
      : t("codeOverrideVia", { via: u.via.join(" ← "), pkg, version });
  if (u.direct === false)
    return breaking
      ? t("codeIndirectBreaking", { pkg })
      : t("codeIndirect", { pkg, version });
  if (u.direct === null && u.ecosystem === "npm")
    return t("codeMaybeIndirect", { pkg, version });
  return t("code", { pkg, version });
}

// What the team does to get the fix, in one line.
export function fixLine(t: FixWords, u: FixLineInput): string {
  const flaws = u.flaws;
  const tag = u.newerTag;
  switch (u.fix) {
    case "code":
      return codeLine(t, u);
    case "build_only":
      return t("buildOnly");
    case "update":
      return t("update", { flaws });
    case "newer_tag":
      return tag ? t("newerTag", { tag, flaws }) : t("newerVersion", { flaws });
    case "upstream":
      return tag ? t("upstreamTag", { tag, flaws }) : t("upstream", { flaws });
    case "unverified":
      if (u.newerUnreadable)
        return tag
          ? t("unverifiedUnreadableTag", { tag, flaws })
          : t("unverifiedUnreadable", { flaws });
      return tag
        ? t("unverifiedTag", { tag, flaws })
        : t("unverified", { flaws });
    default:
      return "";
  }
}

// "EPSS 12%": the chance it is exploited in the next 30 days, as FIRST scores it.
export function epssLabel(epss: number | null): string | null {
  if (epss == null) return null;
  return epss < 0.01 ? "EPSS <1%" : `EPSS ${Math.round(epss * 100)}%`;
}

// Why an image went unchecked, to its key under securityUpdates.unreadable.
export const UNREADABLE: Record<
  string,
  "tooLarge" | "lowDisk" | "lowMemory" | "timedOut" | "unsupported" | "failed"
> = {
  too_large: "tooLarge",
  low_disk: "lowDisk",
  low_memory: "lowMemory",
  timed_out: "timedOut",
  unsupported: "unsupported",
  failed: "failed",
};
