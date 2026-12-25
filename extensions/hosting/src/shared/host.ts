import type {
  App,
  HostCall,
  HostCallInput,
  HostCallOutputs,
  InstanceAction,
  InstanceInput,
  InstanceOutputs,
  StorageCall,
  StorageInput,
  WriteAction,
  WriteInput,
  WriteOutputs,
} from "@deplocloud/sdk/manifest";
import type { ErrorCode } from "@deplocloud/sdk/ui";

declare global {
  var __deplo: { call(action: string, input: unknown): Promise<unknown> };
}

interface AppDetail extends App {
  latestDeployment: {
    id: string;
    status: "queued" | "building" | "success" | "failed" | "cancelled";
    createdAt: string;
    readyAt: string | null;
  } | null;
}

export type Action =
  "apps.read" | InstanceAction | WriteAction | HostCall | StorageCall;

export type Input<A extends Action> = A extends InstanceAction
  ? InstanceInput<A>
  : A extends WriteAction
    ? WriteInput<A>
    : A extends HostCall
      ? HostCallInput<A>
      : A extends StorageCall
        ? StorageInput<A>
        : { appId: string };

export type Output<A extends Action> = A extends InstanceAction
  ? InstanceOutputs[A]
  : A extends WriteAction
    ? WriteOutputs[A]
    : A extends HostCall
      ? HostCallOutputs[A]
      : A extends "storage.insert" | "storage.update" | "storage.delete"
        ? { count: number }
        : A extends StorageCall
          ? unknown
          : AppDetail;

/** Runs a Deplo action; rejects with an error whose code is `codeOf(e)`. */
export const call = <A extends Action>(
  action: A,
  input: Input<A>,
): Promise<Output<A>> =>
  globalThis.__deplo.call(action, input) as Promise<Output<A>>;

export const codeOf = (e: unknown): ErrorCode =>
  (e as { code?: ErrorCode } | null)?.code ?? "INTERNAL";

export type Attempt<T> =
  | { value: T; code?: undefined }
  | { value?: undefined; code: ErrorCode; message: string };

/** The same, for whoever acts on the refusal: it never throws. */
export const attempt = <A extends Action>(
  action: A,
  input: Input<A>,
): Promise<Attempt<Output<A>>> =>
  call(action, input).then(
    (value) => ({ value }),
    (e: Error) => ({ code: codeOf(e), message: String(e?.message ?? e) }),
  );

export interface Budget {
  left(): number;
  has(ms: number): boolean;
}

/** The time of a run, which Deplo ends at 10 s: ask it before each step. */
export function budget(ms = 9_000): Budget {
  const end = Date.now() + ms;
  const left = () => Math.max(0, end - Date.now());
  return { left, has: (need) => left() >= need };
}
