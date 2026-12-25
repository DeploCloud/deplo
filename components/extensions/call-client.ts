import { toast } from "sonner";

import type { CallAnswer } from "@/lib/data/extension-pages";
import { TEAM_HEADER, teamSlugFromPath } from "@/lib/team-path";

export interface Token {
  token: string;
  expiresAt: number;
}

/** A fresh Extension Context Token for the team in the address, or for the instance area when it names none; null when Deplo gives none. */
export async function fetchToken(
  installationId: string,
): Promise<Token | null> {
  const slug = teamSlugFromPath(location.pathname);
  const res = await fetch(
    `/api/extensions/${installationId}/token${slug ? "" : "?area=instance"}`,
    { method: "POST", headers: slug ? { [TEAM_HEADER]: slug } : {} },
  ).catch(() => null);
  return res?.ok ? ((await res.json()) as Token) : null;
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
      : null;
  };
  let res = await send(false);
  // An expired token is renewed once; the page never hears of it.
  if (res?.status === 401) res = (await send(true)) ?? res;
  if (!res) throw { code: "UNAVAILABLE", message: "Deplo did not answer." };
  const answer = (await res.json().catch(() => null)) as CallAnswer | null;
  for (const t of answer?.toasts ?? []) toast[t.kind](t.message);
  if (answer?.ok) return answer.value;
  throw res.status === 401
    ? { code: "FORBIDDEN", message: "The page's access expired." }
    : answer?.error;
}
