import type { GraphQLContext } from "../../graphql/context";

/** One setting a merged settings tool can change, as its own GraphQL document. */
export interface Step<A> {
  key: string;
  when: (args: A) => boolean;
  query: string;
  variables: (args: A) => Record<string, unknown>;
  // Checked for every chosen step before any runs, so a bad combination changes nothing.
  refuse?: (args: A) => string | null;
}

export function stepsFor<A>(steps: Step<A>[], args: A): Step<A>[] {
  const chosen = steps.filter((s) => s.when(args));
  if (!chosen.length)
    throw new Error(
      `Pass at least one setting to change: ${steps.map((s) => s.key).join(", ")}.`,
    );
  for (const step of chosen) {
    const why = step.refuse?.(args);
    if (why) throw new Error(why);
  }
  return chosen;
}

// In order, stopping at the first refusal: the answer names what had already changed.
export async function runSteps<A>(
  steps: Step<A>[],
  args: A,
  ctx: GraphQLContext,
): Promise<Record<string, unknown>> {
  const chosen = stepsFor(steps, args);
  const { runGraphql } = await import("../execute");
  const changed: string[] = [];
  let merged: Record<string, unknown> = {};
  for (const step of chosen) {
    const { data, error } = await runGraphql(
      step.query,
      step.variables(args),
      ctx,
    );
    if (error) {
      const before = changed.length
        ? `Changed ${changed.join(", ")}, then ${step.key}`
        : `${step.key}`;
      const rest = chosen.slice(changed.length + 1).map((s) => s.key);
      throw new Error(
        `${before} was refused: ${error}${rest.length ? ` Not tried: ${rest.join(", ")}.` : ""}`,
      );
    }
    changed.push(step.key);
    for (const value of Object.values(data ?? {}))
      if (value && typeof value === "object") merged = { ...merged, ...value };
  }
  return { changed, ...merged };
}
