import { z } from "zod";

export const slugSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const templateListQuerySchema = z
  .object({
    page: z.number().int().positive().default(1),
    limit: z.number().int().positive().max(100).default(20),
    search: z.string().trim().max(200).default(""),
    order: z.enum(["asc", "desc"]).default("asc"),
    category: slugSchema.optional(),
    featured: z.literal(true).optional(),
    sort: z.literal("name").optional(),
  })
  .strict();

const httpsUrlSchema = z
  .url()
  .max(2048)
  .refine((url) => url.startsWith("https://"));

const apiLinkSchema = z.object({
  label: z.string().min(2).max(80),
  url: httpsUrlSchema,
});

const apiCategorySchema = z.object({
  name: z.string().min(2).max(48),
  icon: z.string().min(3).max(64),
  description: z.string().min(20).max(400),
  slug: slugSchema,
});

const apiTemplateLinksSchema = z
  .object({
    github: httpsUrlSchema.optional(),
    website: httpsUrlSchema.optional(),
    docs: z.array(httpsUrlSchema).optional(),
  })
  .refine((links) => Object.values(links).some(Boolean));

const apiTemplateAlertSchema = z.object({
  type: z.enum(["info", "warning", "destructive"]),
  message: z.string().trim().min(1).max(2_000),
  link: httpsUrlSchema.optional(),
});

// A value only the user has, asked for before Deploy and written into the variable `env`.
const apiTemplateInputSchema = z.object({
  env: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  label: z.string().min(2).max(60),
  help: z.string().min(2).max(200),
  secret: z.boolean().default(false),
});

export type TemplateInput = z.infer<typeof apiTemplateInputSchema>;

const apiTemplateVariantFilesSchema = z.object({
  config: z
    .string()
    .regex(
      /^\/files\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/template\.toml$/,
    ),
  compose: z
    .string()
    .regex(
      /^\/files\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/docker-compose\.yml$/,
    ),
});

// Worked out by the catalog from the logo; anything unreadable is no accent.
const apiAccentSchema = z
  .union([
    z.object({ hue: z.number().min(0).max(360) }),
    z.object({ tone: z.enum(["dark", "light"]) }),
  ])
  .nullable()
  .catch(null);

// A translated screenshot sits in its language's folder: /images/n8n/default/pt-BR/1.webp.
const SCREENSHOT =
  /^\/images\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?[1-9]\d*\.webp$/;

export const apiTemplateVariantSchema = z.object({
  name: z.string().min(2).max(80),
  shortDescription: z.string().min(20).max(240),
  category: apiCategorySchema,
  developedBy: apiLinkSchema,
  links: apiTemplateLinksSchema,
  alerts: z.array(apiTemplateAlertSchema).default([]),
  inputs: z.array(apiTemplateInputSchema).default([]),
  lastUpdate: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  description: z.string().min(20).max(20_000),
  slug: slugSchema,
  logo: z
    .string()
    .regex(
      /^\/images\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/logo\.webp$/,
    )
    .nullable(),
  accent: apiAccentSchema,
  images: z.array(z.string().regex(SCREENSHOT)),
  files: apiTemplateVariantFilesSchema,
});

export const apiTemplateSchema = z
  .object({
    name: z.string().min(2).max(80),
    slug: slugSchema,
    logo: z
      .string()
      .regex(/^\/images\/[a-z0-9]+(?:-[a-z0-9]+)*\/logo\.webp$/)
      .nullable(),
    accent: apiAccentSchema,
    variants: z.array(apiTemplateVariantSchema).min(1),
  })
  .refine(
    ({ variants }) => variants.some(({ slug }) => slug === "default"),
    "A default variant is required.",
  );

const paginationSchema = z.object({
  page: z.number().int().positive(),
  limit: z.number().int().positive().max(100),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});

export const templatesResponseSchema = z.object({
  // One entry this panel cannot read drops out alone, not with its whole page.
  data: z
    .array(z.unknown())
    .transform((entries) =>
      entries.flatMap((entry) => apiTemplateSchema.safeParse(entry).data ?? []),
    ),
  pagination: paginationSchema,
});

const STORY_IMAGE = /^\/images\/storefront\/[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/;

const storySchema = z.object({
  slug: slugSchema,
  headline: z.string().min(1).max(80),
  // A banner's picture, and whether its text reads dark on it.
  image: z.string().regex(STORY_IMAGE),
  tone: z.enum(["dark", "light"]).optional().catch(undefined),
});

// The Templates page storefront, curated in DeploClub; the limits are the API's own.
export const storefrontSchema = z.object({
  // A story without its picture drops out alone: a banner never shows on a plain card.
  stories: z
    .array(z.unknown())
    .max(4)
    .transform((entries) =>
      entries.flatMap((entry) => storySchema.safeParse(entry).data ?? []),
    ),
  collections: z
    .array(
      z.object({
        title: z.string().min(1).max(40),
        subtitle: z.string().max(80),
        slugs: z.array(slugSchema).min(1).max(24),
      }),
    )
    .max(8),
  constellation: z.object({
    top: z.array(slugSchema).max(5),
    bottom: z.array(slugSchema).max(6),
    searches: z.array(z.string().min(1).max(40)).max(12),
    backdrop: z.array(slugSchema).max(80),
  }),
});

export const templateAssetPathSchema = z.union([
  z.string().regex(STORY_IMAGE),
  z.string().regex(SCREENSHOT),
  z
    .string()
    .regex(
      /^\/images\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)?logo\.webp$/,
    ),
  z
    .string()
    .regex(
      /^\/files\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:template\.toml|docker-compose\.yml)$/,
    ),
]);
