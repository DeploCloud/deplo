import type { useTranslations } from "next-intl";
import type { EnvFacet } from "./types";

type FilterWords = ReturnType<typeof useTranslations<"env.filters">>;

export function facetSummary<T>(
  facet: EnvFacet<T>,
  values: string[],
  t: FilterWords,
): string {
  if (facet.options.length === 0) return t("none", { label: facet.label });
  if (values.length === 0) return facet.label;
  if (values.length === 1)
    return (
      facet.options.find((o) => o.value === values[0])?.label ?? facet.label
    );
  return `${facet.label} · ${values.length}`;
}

export function facetTitle<T>(
  facet: EnvFacet<T>,
  values: string[],
  t: FilterWords,
): string {
  return values.length > 0
    ? t("picked", {
        label: facet.label,
        values: facet.options
          .filter((o) => values.includes(o.value))
          .map((o) => o.label)
          .join(", "),
      })
    : t("filterBy", { label: facet.label.toLowerCase() });
}
