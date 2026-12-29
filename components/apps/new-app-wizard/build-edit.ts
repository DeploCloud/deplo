import type { BuildConfig } from "@/lib/types/build";

/** Only what the person changed: a value read from the repository keeps following it. */
export function buildEdit(
  shown: BuildConfig,
  next: BuildConfig,
): Partial<BuildConfig> {
  const edit: Partial<BuildConfig> = Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== shown[key as keyof BuildConfig],
    ),
  );
  // Empty is "work it out" (null), never the empty string that skips a step.
  for (const key of ["buildCommand", "startCommand", "installCommand"] as const)
    if (edit[key] === "") edit[key] = null;
  return edit;
}
