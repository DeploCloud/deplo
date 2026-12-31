import "server-only";

import { instanceHost, productionDomain } from "../../deploy/domains";
import { getTemplateBlueprint } from "../../templates/blueprint";
import { DEFAULT_VARIANT_SLUG } from "@/lib/templates/types";
import {
  getTemplateVariant,
  templateLogoDataUri,
} from "@/lib/templates/catalog";
import {
  inputVariables,
  missingInputs,
  withoutInputs,
} from "@/lib/templates/inputs";
import { type AppSummary } from "./summary";
import { userError } from "../../i18n/user-error";
import { generatedDomainZone } from "../instance-settings/generated-zone";
import { createApp } from "./create";

export interface CreateAppFromTemplateInput {
  templateSlug: string;
  variantSlug?: string;
  name?: string;
  serverId?: string;
  projectId?: string;
  environmentId?: string;
  folderId?: string;
  deploy?: boolean;
  /** A value for each of the variant's inputs, keyed by its env. */
  inputs?: Record<string, string>;
}

export async function createAppFromTemplate(
  input: CreateAppFromTemplateInput,
): Promise<AppSummary> {
  const template = await getTemplateVariant(
    input.templateSlug,
    input.variantSlug?.trim() || DEFAULT_VARIANT_SLUG,
  );
  if (!template) throw userError("apps.templateUnavailable");
  const autoDomain = productionDomain(
    template.slug,
    instanceHost(),
    await generatedDomainZone(),
  );
  const blueprint = getTemplateBlueprint(template, { domain: autoDomain });
  // Inputs are not signed: they never take the place of a value the release gives itself.
  const signed = new Set(
    template.release
      ? blueprint.env.filter((e) => e.value !== "").map((e) => e.key)
      : [],
  );
  const inputs = template.variant.inputs.filter((i) => !signed.has(i.env));
  const values = input.inputs ?? {};
  const missing = missingInputs(inputs, values);
  if (missing.length)
    throw userError("apps.templateInputsMissing", {
      names: missing.map((i) => i.env).join(", "),
    });
  const logo = await templateLogoDataUri(template.variant.logo);

  return createApp({
    name: input.name?.trim() || template.name,
    source: "compose",
    repo: null,
    logo,
    logoFromTemplate: true,
    compose: blueprint.compose,
    store: template.release && {
      templateSlug: template.slug,
      variantSlug: template.variant.slug,
      release: template.release.number,
    },
    env: [
      ...withoutInputs(blueprint.env, inputs),
      ...inputVariables(inputs, values).map(({ key, value, secret }) => ({
        key,
        value,
        type: secret ? ("secret" as const) : ("plain" as const),
      })),
    ],
    autoDeploy: false,
    composeService: blueprint.expose?.service ?? null,
    composePort: blueprint.expose?.port ?? null,
    extraDomains: blueprint.exposes.slice(1).map((expose) => ({
      service: expose.service,
      port: expose.port,
      host: expose.host ?? "",
      path: expose.path ?? null,
    })),
    autoDomain: blueprint.expose ? autoDomain : null,
    autoDomainPath: blueprint.expose?.path ?? null,
    mounts: blueprint.mounts,
    serverId: input.serverId,
    projectId: input.projectId ?? null,
    environmentId: input.environmentId ?? null,
    folderId: input.folderId ?? null,
    deploy: input.deploy ?? false,
    renameClashes: true,
  });
}
