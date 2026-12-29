import type { ErrorCode } from "@deplocloud/sdk/ui";
import { toast } from "sonner";

import type { CallAnswer } from "@/lib/data/extensions/pages";
import { checkSignedIn } from "@/lib/auth/signed-out";
import { clientText } from "@/lib/i18n/client-text";
import { reportServerUnreachable } from "@/lib/server-connection";
import { TEAM_HEADER, teamSlugFromPath } from "@/lib/team-path";

export interface Token {
  token: string;
  expiresAt: number;
}

/** A fresh Extension Context Token for the team in the address, or for the instance area when it names none; throws `{ code, message }` when Deplo gives none. */
export async function fetchToken(installationId: string): Promise<Token> {
  const slug = teamSlugFromPath(location.pathname);
  const res = await fetch(
    `/api/extensions/${installationId}/token${slug ? "" : "?area=instance"}`,
    { method: "POST", headers: slug ? { [TEAM_HEADER]: slug } : {} },
  ).catch(() => null);
  const answer = (await res?.json().catch(() => null)) as
    Token | { error?: string } | null | undefined;
  if (res?.ok && answer) return answer as Token;
  if (res?.status === 401) {
    void checkSignedIn();
    throw { code: "FORBIDDEN", message: clientText("signedOut") };
  }
  throw {
    code: (res && REFUSED[res.status]) ?? "UNAVAILABLE",
    message: (answer as { error?: string } | null | undefined)?.error,
  };
}

// The route's own refusals, before any function runs: a page only reads the code.
const REFUSED: Record<number, ErrorCode> = {
  403: "FORBIDDEN",
  413: "BAD_INPUT",
  503: "UNAVAILABLE",
};

function unreachable() {
  reportServerUnreachable();
  return { code: "UNAVAILABLE", message: clientText("serverUnreachable") };
}

/** Runs one function as who clicks and shows its toasts; throws `{ code, message }`. */
export async function callFunction(
  installationId: string,
  fn: string,
  input: unknown,
  // Renews the token on the way when `renew`.
  token: (renew: boolean) => Promise<string | null>,
): Promise<unknown> {
  const send = async (renew: boolean) => {
    const t = await token(renew);
    return t
      ? fetch(`/api/extensions/${installationId}/call`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: t, fn, input }),
        }).catch(() => null)
      : undefined;
  };
  let res = await send(false);
  // An expired token is renewed once; the page never hears of it.
  if (res?.status === 401) res = (await send(true)) ?? res;
  if (res === undefined) throw { code: "UNAVAILABLE" };
  if (!res) throw unreachable();
  const answer = (await res.json().catch(() => null)) as
    CallAnswer | { ok?: never; toasts?: never; error: string } | null;
  for (const t of answer?.toasts ?? []) toast[t.kind](t.message);
  if (answer?.ok) return answer.value;
  if (res.status === 401)
    throw { code: "FORBIDDEN", message: clientText("accessExpired") };
  if (!answer && res.status >= 500) throw unreachable();
  throw typeof answer?.error === "string"
    ? { code: REFUSED[res.status], message: answer.error }
    : answer?.error;
}
