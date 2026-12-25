import {
  type ActivationSent,
  type CustomerRow,
  type EmailTexts,
  type IntegrationRow,
  LOCALES,
  ok,
  type Result,
} from "./shared/types";

const WEEK_MS = 7 * 24 * 3600_000;

export async function sendActivation(
  _customer: CustomerRow,
  _integration: IntegrationRow,
): Promise<Result<ActivationSent>> {
  return ok({
    sent_by: "deplo",
    url: null,
    expires_at: new Date(Date.now() + WEEK_MS).toISOString(),
  });
}

/** What the Email page starts from. */
export const defaultTexts = () =>
  Object.fromEntries(
    LOCALES.map((l) => [l, { subject: "", text: "{link}" }]),
  ) as EmailTexts;
