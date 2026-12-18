import type { TemplateInput } from "./schema";

/** The inputs a deploy still has no value for. */
export function missingInputs(
  inputs: TemplateInput[],
  values: Record<string, string>,
): TemplateInput[] {
  return inputs.filter((input) => !values[input.env]?.trim());
}

/** Each input as the App variable it fills, a secret input as a secret. */
export function inputVariables(
  inputs: TemplateInput[],
  values: Record<string, string>,
): { key: string; value: string; secret: boolean }[] {
  return inputs.map((input) => ({
    key: input.env,
    value: values[input.env]?.trim() ?? "",
    secret: input.secret,
  }));
}

/** A template's variables without the ones its inputs fill, which the deploy asks for instead. */
export function withoutInputs<T extends { key: string }>(
  env: T[],
  inputs: TemplateInput[],
): T[] {
  return env.filter((row) => !inputs.some((input) => input.env === row.key));
}
