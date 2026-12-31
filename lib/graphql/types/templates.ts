import { builder } from "../builder";
import { matchesQuery } from "@/lib/match-query";
import {
  createAppFromTemplate,
  type CreateAppFromTemplateInput,
} from "@/lib/data/apps/create-from-template";
import { listCatalog } from "@/lib/templates/catalog";
import {
  latestStoreReleases,
  type StoreRelease,
} from "@/lib/templates/releases";
import type { TemplateInput } from "@/lib/templates/schema";
import { AppRef } from "./app/app-object";

// The App Store's API names; the template ones stay working, deprecated, until the next major.
const NAMES = {
  store: {
    input: "StoreAppInput",
    variant: "StoreAppVariant",
    value: "StoreAppInputValue",
    create: "CreateAppFromStoreInput",
    slug: "storeAppSlug",
    list: "storeApps",
    mutation: "createAppFromStore",
  },
  template: {
    input: "TemplateInput",
    variant: "TemplateVariantSummary",
    value: "TemplateInputValue",
    create: "CreateAppFromTemplateInput",
    slug: "templateSlug",
    list: "templateVariants",
    mutation: "createAppFromTemplate",
  },
} as const;
type Names = (typeof NAMES)[keyof typeof NAMES];

type CreateArgs = { [slug in Names["slug"]]?: string } & {
  variantSlug?: string | null;
  name?: string | null;
  serverId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
  folderId?: string | null;
  deploy?: boolean | null;
  inputs?: { env: string; value: string }[] | null;
};

interface TemplateVariantSummary {
  templateSlug: string;
  variantSlug: string;
  name: string;
  variantName: string;
  category: string;
  shortDescription: string;
  docsUrl: string | null;
  inputs: TemplateInput[];
  version: string | null;
  managed: boolean;
}

function variantRef(n: Names) {
  const inputRef = builder.objectRef<TemplateInput>(n.input).implement({
    description:
      "A value only the user has, such as an API key, that the app needs before its first deploy.",
    fields: (t) => ({
      env: t.exposeString("env", {
        description: `The App variable it fills; the key in ${n.mutation} inputs.`,
      }),
      label: t.exposeString("label"),
      help: t.exposeString("help"),
      secret: t.exposeBoolean("secret"),
    }),
  });
  return builder.objectRef<TemplateVariantSummary>(n.variant).implement({
    description: "A deployable variant of an app in the App Store.",
    fields: (t) => ({
      [n.slug]: t.string({ resolve: (v) => v.templateSlug }),
      variantSlug: t.exposeString("variantSlug"),
      name: t.exposeString("name"),
      variantName: t.exposeString("variantName"),
      category: t.exposeString("category"),
      shortDescription: t.exposeString("shortDescription"),
      docsUrl: t.exposeString("docsUrl", { nullable: true }),
      version: t.exposeString("version", {
        nullable: true,
        description:
          "The version a new App gets; null when the App Store does not say.",
      }),
      managed: t.exposeBoolean("managed", {
        description:
          "True when Deplo keeps an App made from it updated; its compose file is then the App Store's.",
      }),
      inputs: t.field({
        type: [inputRef],
        description: `What ${n.mutation} must be given in inputs.`,
        resolve: (variant) => variant.inputs,
      }),
    }),
  });
}

function createInputType(n: Names) {
  const value = builder.inputType(n.value, {
    fields: (t) => ({
      env: t.string({ required: true }),
      value: t.string({ required: true }),
    }),
  });
  return builder.inputType(n.create, {
    fields: (t) => ({
      [n.slug]: t.string({
        required: true,
        description: `The app's slug from ${n.list}.`,
      }),
      variantSlug: t.string({
        required: false,
        description: 'The variant slug. Omitted uses the "default" variant.',
      }),
      name: t.string({
        required: false,
        description: "The new App name. Omitted uses the app's own name.",
      }),
      serverId: t.id({ required: false }),
      projectId: t.id({ required: false }),
      environmentId: t.id({ required: false }),
      folderId: t.id({ required: false }),
      deploy: t.boolean({
        required: false,
        description:
          "Request the first deployment. Defaults to false; a token also needs deploy_apps.",
      }),
      inputs: t.field({
        type: [value],
        required: false,
        description: `A value for each input the variant lists in ${n.list}. Refused when one is missing.`,
      }),
    }),
  });
}

function flattenTemplateVariants(
  catalog: Awaited<ReturnType<typeof listCatalog>>,
  releases: ReadonlyMap<string, StoreRelease>,
  q?: string,
  category?: string,
): TemplateVariantSummary[] {
  const categorySlug = category?.trim().toLowerCase();
  const query = q?.trim();

  return catalog.flatMap((template) =>
    template.variants
      .filter(
        (variant) => !categorySlug || variant.category.slug === categorySlug,
      )
      .filter(
        (variant) =>
          !query ||
          matchesQuery(
            query,
            template.name,
            template.slug,
            variant.name,
            variant.slug,
            variant.shortDescription,
            variant.category.name,
            variant.category.slug,
          ),
      )
      .map((variant) => ({
        templateSlug: template.slug,
        variantSlug: variant.slug,
        name: template.name,
        variantName: variant.name,
        category: variant.category.name,
        shortDescription: variant.shortDescription,
        docsUrl: variant.links.docs?.[0] ?? null,
        inputs: variant.inputs,
        version:
          releases.get(`${template.slug}/${variant.slug}`)?.version ?? null,
        managed: releases.has(`${template.slug}/${variant.slug}`),
      })),
  );
}

function register(n: Names, replacedBy?: Names) {
  const variant = variantRef(n);
  const input = createInputType(n);

  builder.queryFields((t) => ({
    [n.list]: t.field({
      type: [variant],
      authScopes: { loggedIn: true },
      description: "List the deployable variants of the apps in the App Store.",
      deprecationReason: replacedBy && `Use ${replacedBy.list}.`,
      args: {
        q: t.arg.string({
          required: false,
          description:
            "Keep variants whose app, variant, category or description matches.",
        }),
        category: t.arg.string({
          required: false,
          description: "Filter by the category slug.",
        }),
      },
      resolve: async (_root, { q, category }) =>
        flattenTemplateVariants(
          await listCatalog(),
          await latestStoreReleases(),
          q ?? undefined,
          category ?? undefined,
        ),
    }),
  }));

  builder.mutationFields((t) => ({
    [n.mutation]: t.field({
      type: AppRef,
      authScopes: { capability: "create_apps" },
      description: "Create an idle App from an app in the App Store.",
      deprecationReason: replacedBy && `Use ${replacedBy.mutation}.`,
      args: { input: t.arg({ type: input, required: true }) },
      resolve: (_root, args) => {
        // A per-name key widens Pothos' inferred shape; GraphQL has already typed every field.
        const input = args.input as CreateArgs;
        return createAppFromTemplate({
          templateSlug: input[n.slug]!,
          variantSlug: input.variantSlug ?? undefined,
          name: input.name ?? undefined,
          serverId: input.serverId ?? undefined,
          projectId: input.projectId ?? undefined,
          environmentId: input.environmentId ?? undefined,
          folderId: input.folderId ?? undefined,
          deploy: input.deploy ?? false,
          inputs: Object.fromEntries(
            (input.inputs ?? []).map(({ env, value }) => [env, value]),
          ),
        } satisfies CreateAppFromTemplateInput);
      },
    }),
  }));
}

register(NAMES.store);
register(NAMES.template, NAMES.store);
