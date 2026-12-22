import "server-only";

// The calls that act on no Deplo resource: what a person set, a request out, a word to who clicked.
import type {
  HostCall,
  HostCallInput,
  Manifest,
} from "@deplocloud/sdk/manifest";

import { storedSettings } from "../settings";
import { netFetch } from "./net-fetch";
import { V1Error } from "./v1";

export type Toast = Required<HostCallInput<"ui.toast">>;

interface OwnContext {
  slug: string;
  manifest: Manifest;
  privateToo: boolean;
  toasts: Toast[];
}

export async function runOwn(
  call: HostCall,
  input: Record<string, unknown>,
  ctx: OwnContext,
): Promise<unknown> {
  switch (call) {
    case "settings.read": {
      const set = await storedSettings(ctx.slug, ctx.manifest.settings);
      return set.get(input.name as string)?.value ?? null;
    }
    case "net.fetch":
      return netFetch(input as HostCallInput<"net.fetch">, ctx);
    case "ui.toast":
      ctx.toasts.push(input as Toast);
      return null;
    case "ui.slot":
      throw new V1Error("UNAVAILABLE", "ui.slot is not supported yet.");
  }
}
