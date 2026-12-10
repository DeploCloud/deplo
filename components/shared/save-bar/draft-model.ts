export const same = (a: unknown, b: unknown) =>
  Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

export type DraftState<T> = { server: T; saved: T; value: T };

export const freshDraft = <T>(server: T): DraftState<T> => ({
  server,
  saved: server,
  value: server,
});

// A refresh moves the baseline; an edit in progress survives it, an untouched field follows.
export function rebaseDraft<T>(state: DraftState<T>, server: T): DraftState<T> {
  if (same(state.server, server)) return state;
  const untouched = same(state.value, state.saved);
  return { server, saved: server, value: untouched ? server : state.value };
}

// A list is one problem per field, so the bar counts fields rather than sections.
export type SectionFlags = {
  dirty: boolean;
  problem?: string | string[] | null;
};

export function summarize(sections: Iterable<SectionFlags>) {
  let count = 0;
  let problems = 0;
  for (const s of sections) {
    if (!s.dirty) continue;
    count++;
    if (s.problem) problems += Array.isArray(s.problem) ? s.problem.length : 1;
  }
  return { count, problems };
}

// One section at a time: a confirm dialog never stacks on another, and a failure stays put.
export async function saveSections(
  sections: { save: () => Promise<boolean> }[],
  onError: (e: unknown) => void,
): Promise<{ saved: number; failed: number }> {
  let saved = 0;
  let failed = 0;
  for (const s of sections) {
    try {
      if (await s.save()) saved++;
      else failed++;
    } catch (e) {
      onError(e);
      failed++;
    }
  }
  return { saved, failed };
}
