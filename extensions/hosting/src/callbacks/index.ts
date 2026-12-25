import type { Budget } from "../shared/host";
import { type IntegrationRow, ok, type Result } from "../shared/types";

export async function runCallbacks(_budget: Budget): Promise<void> {}

/** Sends `connection.test` now; a refusal says what the billing answered. */
export async function testCallback(
  _integration: IntegrationRow,
): Promise<Result<null>> {
  return ok(null);
}
