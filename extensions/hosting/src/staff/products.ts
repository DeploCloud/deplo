import type { InstanceTemplate } from "@deplocloud/sdk/manifest";
import { type Fn, ok, type ProductRow, refuse } from "../shared/types";

const list: Fn<Record<string, never>, ProductRow[]> = async () => ok([]);

const templates: Fn<Record<string, never>, InstanceTemplate[]> = async () =>
  ok([]);

const save: Fn<
  { product: Omit<ProductRow, "active" | "created_at" | "updated_at"> },
  ProductRow
> = async ({ product }) =>
  ok({ ...product, active: false, created_at: "", updated_at: "" });

const activate: Fn<{ id: string; active: boolean }, null> = async () =>
  refuse("product_not_found", "provider", "There is no such product.");

export const functions = {
  "products.list": list,
  "products.templates": templates,
  "products.save": save,
  "products.activate": activate,
};
