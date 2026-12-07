import { builder } from "./builder";

// Args-only paging (API-17): a list stays a list, and these args are optional and additive.
export const pageArgs = builder.args((t) => ({
  limit: t.int({
    required: false,
    description:
      "Rows to return, 1 to 1000. Without it, the field says its default.",
  }),
  offset: t.int({
    required: false,
    description: "Rows to skip before the first one returned. Default 0.",
  }),
}));

export interface PageArgs {
  limit?: number | null;
  offset?: number | null;
}

export function pageOf<T>(rows: T[], a: PageArgs): T[] {
  const offset = Math.max(a.offset ?? 0, 0);
  if (a.limit == null) return rows.slice(offset);
  return rows.slice(offset, offset + Math.min(Math.max(a.limit, 1), 1000));
}
