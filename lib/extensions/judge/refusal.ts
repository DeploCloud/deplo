import "server-only";

type RefusalCode =
  "FORBIDDEN" | "RATE_LIMITED" | "BAD_INPUT" | "UNAVAILABLE" | "CONFLICT";

/** A no of the Judge, with its code; the reason stays in the log. */
export class ExtensionRefused extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string = code,
  ) {
    super(message);
  }
}

/** The one answer to a filter's "no", so the extension learns nothing from it. */
export class ExtensionForbidden extends ExtensionRefused {
  constructor() {
    super("FORBIDDEN");
  }
}

/** What a check after the filters refuses with: rate, support, input or quota (architecture §3). */
export interface Refusal {
  code: Exclude<RefusalCode, "FORBIDDEN">;
  reason: string;
  message: string;
}

export const NO_TEAM: Refusal = {
  code: "BAD_INPUT",
  reason: "a Deplo action needs a team",
  message:
    "Deplo found no team for this call: name an existing resource, or give a teamId.",
};

export const isNoTeam = (e: unknown) =>
  e instanceof ExtensionRefused && e.message === NO_TEAM.message;
