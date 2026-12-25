import {
  type BillingRequestRow,
  type Fn,
  type IntegrationRow,
  ok,
  type Page,
  refuse,
} from "../shared/types";

/** Neither the key nor the secret leaves the worker again. */
export type IntegrationView = Omit<
  IntegrationRow,
  "key_hash" | "callback_secret"
>;

const notFound = () =>
  refuse("integration_not_found", "provider", "There is no such integration.");

const list: Fn<Record<string, never>, IntegrationView[]> = async () => ok([]);

const save: Fn<
  {
    id?: string;
    name: string;
    type: IntegrationRow["type"];
    allowedIps: string[];
    perMinute: number;
    callbackUrl: string | null;
    activationBy: IntegrationRow["activation_by"];
  },
  IntegrationView
> = async () => notFound();

/** The only time the key is said. */
const newKey: Fn<{ id: string }, { key: string }> = async () => notFound();
const newSecret: Fn<{ id: string }, { secret: string }> = async () =>
  notFound();
const disable: Fn<{ id: string }, null> = async () => notFound();
const test: Fn<{ id: string }, null> = async () => notFound();

const requests: Fn<
  { id: string; page: number },
  Page<BillingRequestRow>
> = async ({ page }) => ok({ rows: [], page, more: false });

export const functions = {
  "integrations.list": list,
  "integrations.save": save,
  "integrations.new_key": newKey,
  "integrations.new_secret": newSecret,
  "integrations.disable": disable,
  "integrations.test": test,
  "integrations.requests": requests,
};
