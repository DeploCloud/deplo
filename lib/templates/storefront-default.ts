import { messagesFor } from "@/lib/i18n/catalog";
import { asLocale, DEFAULT_LOCALE } from "@/lib/i18n/locales";
import type { Storefront } from "./types";

/** What the page shows until the template service publishes its own, in the panel language `locale`. */
export function defaultStorefront(locale: string): Storefront {
  const text = messagesFor(asLocale(locale) ?? DEFAULT_LOCALE).templates
    .storefront;
  const { popular, light, money } = text.collections;
  return {
    stories: [
      ["n8n", text.stories.n8n],
      ["openclaw", text.stories.openclaw],
      ["home-assistant", text.stories.homeAssistant],
    ].map(([slug, headline]) => ({
      slug,
      headline,
      image: `/images/storefront/${slug}.webp`,
    })),
    collections: [
      { ...popular, slugs: POPULAR },
      { ...light, slugs: LIGHT },
      { ...money, slugs: MONEY },
    ],
    constellation: {
      ...CONSTELLATION,
      // Each one is a word the templates' own text holds in that language.
      searches: ["git", "wordpress", ...Object.values(text.searches)],
    },
  };
}

const POPULAR = [
  "affine",
  "immich",
  "docmost",
  "twenty",
  "plane",
  "nextcloud",
  "vaultwarden",
  "uptime-kuma",
  "n8n",
  "plausible",
  "metabase",
  "mattermost",
];

const LIGHT = [
  "memos",
  "linkwarden",
  "it-tools",
  "freshrss",
  "excalidraw",
  "vaultwarden",
  "uptime-kuma",
  "privatebin",
  "homarr",
  "wallos",
  "kutt",
  "searxng",
  "draw-io",
];

const MONEY = [
  "actual-budget",
  "wallos",
  "invoiceshelf",
  "firefly-iii",
  "ghostfolio",
];

const CONSTELLATION = {
  top: ["wordpress", "nextcloud", "home-assistant", "n8n"],
  bottom: ["gitea", "immich", "vaultwarden", "metabase", "plausible"],
  backdrop: [
    "mattermost",
    "matomo",
    "nocodb",
    "baserow",
    "chatwoot",
    "docmost",
    "affine",
    "twenty",
    "plane",
    "paperless-ngx",
    "dify",
    "open-webui",
    "odoo",
    "budibase",
    "infisical",
    "mautic",
    "docuseal",
    "changedetection-io",
    "convertx",
    "pairdrop",
    "bentopdf",
    "drawdb",
    "snipe-it",
    "tandoor-recipes",
    "memos",
    "linkwarden",
    "freshrss",
    "excalidraw",
    "it-tools",
    "privatebin",
    "homarr",
    "kutt",
    "searxng",
    "super-productivity",
    "wallos",
    "actual-budget",
    "firefly-iii",
    "ghostfolio",
    "invoiceshelf",
    "uptime-kuma",
    "draw-io",
  ],
};
