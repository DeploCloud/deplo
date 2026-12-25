import type { InstanceUser } from "@deplocloud/sdk/manifest";
import { lifecycle } from "../engine";
import { one } from "../shared/store";
import {
  type ActivationSent,
  type CustomerRow,
  type Fn,
  type LifecycleOp,
  ok,
  type Page,
  refuse,
  type ServiceRow,
} from "../shared/types";

export interface CustomerCard {
  customer: CustomerRow;
  services: ServiceRow[];
  /** Null when Deplo no longer has the user. */
  user: InstanceUser | null;
}

const notFound = () =>
  refuse("customer_not_found", "provider", "There is no such customer.");

const list: Fn<{ search?: string; page: number }, Page<CustomerRow>> = async ({
  page,
}) => ok({ rows: [], page, more: false });

const read: Fn<{ id: string }, CustomerCard> = async () => notFound();

const sendLink: Fn<{ id: string }, ActivationSent> = async () => notFound();

const linkUser: Fn<{ id: string; email: string }, null> = async () =>
  notFound();

const change: Fn<{ serviceId: string; op: LifecycleOp }, ServiceRow> = async ({
  serviceId,
  op,
}) => {
  const service = await one("services", { id: serviceId });
  return service
    ? lifecycle(service, op, { by: "staff" })
    : refuse("service_not_found", "provider", "There is no such service.");
};

/** `part` is a piece of the file; the page asks again until `cursor` is null. */
const exportData: Fn<
  { id: string; cursor?: string },
  { part: unknown; cursor: string | null }
> = async () => notFound();

export const functions = {
  "customers.list": list,
  "customers.read": read,
  "customers.send_link": sendLink,
  "customers.link_user": linkUser,
  "customers.lifecycle": change,
  "customers.export": exportData,
};
