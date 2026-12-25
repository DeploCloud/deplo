import type { AbuseResult } from "@deplocloud/sdk/manifest";
import { type Fn, ok } from "../shared/types";

export type AbuseFound = AbuseResult;

const search: Fn<
  {
    ip: string;
    at: string;
    windowMinutes: number;
    port?: number;
    host?: string;
  },
  AbuseFound
> = async () => ok({ matches: [], unreachable: [], incomplete: [] });

export const functions = { "abuse.search": search };
