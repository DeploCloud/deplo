import type { StorageSelectInput } from "@deplocloud/sdk/manifest";
import { randomId } from "./crypto";
import { call, codeOf } from "./host";
import type {
  BillingRequestRow,
  CallbackRow,
  CustomerRow,
  EmailTexts,
  IntegrationRow,
  ProductRow,
  ServiceIpRow,
  ServiceRow,
  StaffActionRow,
} from "./types";

interface Rows {
  products: ProductRow;
  integrations: IntegrationRow;
  customers: CustomerRow;
  services: ServiceRow;
  service_ips: ServiceIpRow;
  callbacks: CallbackRow;
  billing_requests: BillingRequestRow;
  staff_actions: StaffActionRow;
}
export type Table = keyof Rows;
type Column<T extends Table> = keyof Rows[T] & string;

type Comparison = Extract<
  NonNullable<StorageSelectInput["where"]>[string],
  { eq?: unknown }
>;
/** Every condition must hold; null means "is null". */
export type Where<T extends Table> = {
  [C in Column<T>]?: Rows[T][C] | Comparison;
};

type Nullable<R> = {
  [C in keyof R]: null extends R[C] ? C : never;
}[keyof R];
/** The columns db/schema.json gives a default to. */
type Defaulted =
  | "created_at"
  | "updated_at"
  | "at"
  | "active"
  | "activated"
  | "main"
  | "inputs_json"
  | "addons_json"
  | "allowed_ips_json"
  | "warned_json"
  | "per_minute"
  | "activation_by"
  | "window_start"
  | "window_count"
  | "lease_until"
  | "next_run_at"
  | "checked_at"
  | "next_at"
  | "attempts"
  | "count";
/** A row to insert: a column that is nullable or has a default may be left out. */
export type New<T extends Table> = Partial<Rows[T]> &
  Omit<Rows[T], Nullable<Rows[T]> | Defaulted>;

interface Options<T extends Table, C extends Column<T>> {
  columns?: C[];
  orderBy?: { column: Column<T>; direction?: "asc" | "desc" }[];
  limit?: number;
  offset?: number;
}

/** An undefined value is lost on its way to Deplo, and what is left could match every row. */
function given<W extends object | undefined>(where: W): W {
  for (const [column, value] of Object.entries(where ?? {}))
    if (value === undefined) throw new Error(`no value for ${column}`);
  return where;
}

export const all = async <T extends Table, C extends Column<T> = Column<T>>(
  table: T,
  where?: Where<T>,
  options?: Options<T, C>,
): Promise<Pick<Rows[T], C>[]> =>
  call("storage.select", {
    table,
    where: given(where) as StorageSelectInput["where"],
    ...options,
  }) as Promise<Pick<Rows[T], C>[]>;

export const one = async <T extends Table>(
  table: T,
  where: Where<T>,
): Promise<Rows[T] | null> =>
  ((await all(table, where, { limit: 1 })) as Rows[T][])[0] ?? null;

const KEYS: { [T in Table]?: Column<T>[] } = {
  customers: ["integration_id", "billing_id"],
  services: ["integration_id", "order_id"],
  service_ips: ["service_id", "address"],
};

/** False when the primary key is taken: another run was first. */
export async function insert<T extends Table>(
  table: T,
  row: New<T>,
): Promise<boolean> {
  try {
    await call("storage.insert", { table, rows: [row as never] });
    return true;
  } catch (e) {
    if (codeOf(e) !== "CONFLICT") throw e;
    // A full storage refuses with the same code, and then nobody was first.
    const key = (KEYS[table] ?? ["id"]) as Column<T>[];
    const taken = Object.fromEntries(key.map((c) => [c, row[c]]));
    if (await one(table, taken as Where<T>)) return false;
    throw e;
  }
}

/** How many rows it changed. */
export const update = async <T extends Table>(
  table: T,
  where: Where<T>,
  set: Partial<Rows[T]>,
): Promise<number> =>
  (
    await call("storage.update", {
      table,
      where: given(where) as never,
      set: set as never,
    })
  ).count;

export const remove = async <T extends Table>(
  table: T,
  where: Where<T>,
): Promise<number> =>
  (await call("storage.delete", { table, where: given(where) as never })).count;

/** Deplo tells how much is used to nobody, but it refuses even a write that changes nothing once it is too much. */
export const storageFull = (): Promise<boolean> =>
  update("staff_actions", { id: "" }, { target: null }).then(
    () => false,
    (e: unknown) => {
      if (codeOf(e) === "CONFLICT") return true;
      throw e;
    },
  );

type Leased = "services" | "callbacks";
const EPOCH = "1970-01-01T00:00:00.000Z";

/** The token of a lease on the row, or null while somebody holds it. It outlives a run on purpose. */
export async function claim<T extends Leased>(
  table: T,
  key: Where<T>,
  forMs = 60_000,
): Promise<string | null> {
  const token = randomId("lease");
  const now = Date.now();
  const count = await update<Leased>(
    table,
    { ...key, lease_until: { lt: new Date(now).toISOString() } },
    {
      lease_token: token,
      lease_until: new Date(now + forMs).toISOString(),
    },
  );
  return count === 1 ? token : null;
}

/** Writes `set` and gives the row back, only while the token is ours. */
export const release = async <T extends Leased>(
  table: T,
  key: Where<T>,
  token: string,
  set: Partial<Rows[T]>,
): Promise<boolean> =>
  (await update<Leased>(
    table,
    { ...key, lease_token: token },
    { ...(set as object), lease_token: null, lease_until: EPOCH },
  )) === 1;

export interface Settings {
  maxWaitMinutes: number;
  requestLogMonths: number;
  staffLogMonths: number;
}
interface Kv {
  settings: Partial<Settings>;
  /** The steps of "Start selling" that staff skipped. */
  "selling.skipped": string[];
  "email.texts": Partial<EmailTexts>;
  "email.tested_at": string;
  /** Server ids. */
  "servers.offline": string[];
  /** The integration whose billing answered last too slowly. */
  "callbacks.last_slow": string;
}

export const readKv = <K extends keyof Kv>(key: K) =>
  call("storage.read", { key }) as Promise<Kv[K] | null>;
export const writeKv = async <K extends keyof Kv>(key: K, value: Kv[K]) => {
  await call("storage.write", { key, value: value as never });
};

export const settings = async (): Promise<Settings> => ({
  maxWaitMinutes: 10,
  requestLogMonths: 12,
  staffLogMonths: 24,
  ...(await readKv("settings")),
});
