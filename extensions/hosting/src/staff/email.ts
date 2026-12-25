import { defaultTexts } from "../activation";
import { type EmailTexts, type Fn, ok } from "../shared/types";

export interface EmailSettings {
  /** The provider's own; a language without one uses the default. */
  texts: Partial<EmailTexts>;
  defaults: EmailTexts;
  testedAt: string | null;
}

const read: Fn<Record<string, never>, EmailSettings> = async () =>
  ok({ texts: {}, defaults: defaultTexts(), testedAt: null });

const save: Fn<{ texts: Partial<EmailTexts> }, null> = async () => ok(null);

const test: Fn<{ to: string }, null> = async () => ok(null);

export const functions = {
  "email.read": read,
  "email.save": save,
  "email.test": test,
};
