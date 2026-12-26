"use client";

import * as React from "react";
import { applyEnvFilters, facetCounts, withoutGoneValues } from "./filtering";
import { EMPTY_ENV_FILTERS } from "./types";
import type { EnvFacet, EnvFilterState, FilterableVar } from "./types";

export function useEnvFilters<T extends FilterableVar>(
  rows: T[],
  facets: EnvFacet<T>[],
  extraHaystack?: (row: T) => string,
) {
  const [picked, setState] = React.useState<EnvFilterState>(EMPTY_ENV_FILTERS);
  const state = React.useMemo(
    () => withoutGoneValues(picked, facets),
    [picked, facets],
  );

  const shown = React.useMemo(
    () => applyEnvFilters(rows, state, facets, extraHaystack),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, state, facets],
  );
  const counts = React.useMemo(
    () => facetCounts(rows, state, facets, extraHaystack),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, state, facets],
  );

  const clear = React.useCallback(
    () => setState((s) => ({ ...EMPTY_ENV_FILTERS, sort: s.sort })),
    [],
  );

  return { state, setState, clear, shown, counts };
}
