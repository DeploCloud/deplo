/** How long a backup paused the App, in the units its label uses, or null when it was not paused. */
export function heldParts(
  heldMs: number | null | undefined,
): { unit: "under" | "seconds" | "minutes"; min: number; s: number } | null {
  if (!heldMs || heldMs <= 0) return null;
  if (heldMs < 1000) return { unit: "under", min: 0, s: 0 };
  const s = Math.round(heldMs / 100) / 10;
  if (s < 60) return { unit: "seconds", min: 0, s };
  const total = Math.round(s);
  return { unit: "minutes", min: Math.floor(total / 60), s: total % 60 };
}

/** "App paused 2.1 s" for a backup row, or null when the App was not paused. */
export function heldLabel(heldMs: number | null | undefined): string | null {
  const held = heldParts(heldMs);
  if (!held) return null;
  if (held.unit === "under") return "App paused under 1 s";
  if (held.unit === "seconds") return `App paused ${held.s} s`;
  return `App paused ${held.min} min ${held.s} s`;
}
