import { type Ctx, empty } from "../shared/kit";

export function render({ root, t }: Ctx) {
  root.append(empty(t("ui.common.empty")));
}
