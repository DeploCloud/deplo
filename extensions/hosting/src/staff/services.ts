import { lifecycle } from "../engine";
import { one } from "../shared/store";
import {
  type ApiUsage,
  type Fn,
  type LifecycleOp,
  ok,
  type Page,
  refuse,
  type ServiceIpRow,
  type ServiceRow,
  type State,
} from "../shared/types";

export interface ServiceDetail {
  service: ServiceRow;
  ips: ServiceIpRow[];
  /** Null when there is no time to measure it. */
  usage: ApiUsage | null;
}

const notFound = () =>
  refuse("service_not_found", "provider", "There is no such service.");

const list: Fn<
  { search?: string; state?: State; page: number },
  Page<ServiceRow>
> = async ({ page }) => ok({ rows: [], page, more: false });

const read: Fn<{ id: string }, ServiceDetail> = async () => notFound();

const change: Fn<{ serviceId: string; op: LifecycleOp }, ServiceRow> = async ({
  serviceId,
  op,
}) => {
  const service = await one("services", { id: serviceId });
  return service ? lifecycle(service, op, { by: "staff" }) : notFound();
};

const again: Fn<{ id: string }, ServiceRow> = async () => notFound();

const toServer: Fn<{ id: string; serverId: string }, ServiceRow> = async () =>
  notFound();

export const functions = {
  "services.list": list,
  "services.read": read,
  "services.lifecycle": change,
  "services.retry": again,
  "services.move": toServer,
};
