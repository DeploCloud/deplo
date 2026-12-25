import { type Fn, ok } from "../shared/types";

export interface Overview {
  counts: { active: number; provisioning: number; suspended: number };
  /** What needs somebody; each line leads to its page. */
  problems: { kind: string; count: number; page: string }[];
  /** "Start selling", in order. */
  steps: { step: string; done: boolean; skipped: boolean }[];
}

const read: Fn<Record<string, never>, Overview> = async () =>
  ok({
    counts: { active: 0, provisioning: 0, suspended: 0 },
    problems: [],
    steps: [],
  });

const skip: Fn<{ step: string; skipped: boolean }, null> = async () => ok(null);

export const functions = { "overview.read": read, "overview.skip": skip };
