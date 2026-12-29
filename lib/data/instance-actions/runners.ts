import type {
  InstanceAction,
  instanceInputs,
  InstanceOutputs,
} from "@deplocloud/sdk/manifest";
import type { z } from "zod";

import type { InstanceContext } from "../../extensions/host/executor-instance";

/** Some of the instance actions, each on the SDK schema's parsed input and typed on what it promises to answer. */
export type InstanceRunners<A extends InstanceAction> = {
  [K in A]: (
    input: z.output<(typeof instanceInputs)[K]>,
    ctx: InstanceContext,
  ) => Promise<InstanceOutputs[K]>;
};
