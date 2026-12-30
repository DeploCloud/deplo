import { templatesApiBase } from "../../templates/api-base";

const T0 = "2026-01-01T00:00:00.000Z";
const CONFIG = `[variables]
main_domain = "\${domain}"

[[config.domains]]
serviceName = "web"
port = 80
host = "\${main_domain}"

[[config.domains]]
serviceName = "web"
port = 81
host = "api.\${main_domain}"
`;
const PLAIN = "services:\n  web:\n    image: acme/web:1\n";

interface Fake {
  compose?: string;
  inputs?: { env: string; label: string; help: string; secret?: boolean }[];
}

/** An admin's own template service that signs nothing and knows these templates, each with a default variant. */
export function fakeCatalog(templates: Record<string, Fake>): {
  restore: () => void;
  asked: string[];
  down: Set<string>;
} {
  const real = globalThis.fetch;
  const asked: string[] = [];
  const down = new Set<string>();
  const about = (slug: string) => ({
    name: slug,
    slug,
    logo: null,
    accent: null,
    variants: [
      {
        name: "Default",
        slug: "default",
        shortDescription: "An App of the tests, one container and no more.",
        description: "An App of the tests, one container and no more.",
        category: {
          name: "AI",
          slug: "ai",
          icon: "sparkles",
          description: "Assistants, models and the tools around them.",
        },
        developedBy: { label: "Acme", url: "https://example.com" },
        links: { website: "https://example.com" },
        lastUpdate: T0,
        createdAt: T0,
        logo: null,
        accent: null,
        images: [],
        inputs: templates[slug]!.inputs ?? [],
        files: {
          config: `/files/${slug}/default/template.toml`,
          compose: `/files/${slug}/default/docker-compose.yml`,
        },
      },
    ],
  });
  const slugs = Object.keys(templates);
  process.env.DEPLO_TEMPLATES_API_URL = "https://templates.example.com";
  globalThis.fetch = (async (input: string) => {
    const path = input.slice(templatesApiBase().length).split("?")[0]!;
    asked.push(path);
    if (down.has(path)) return new Response("busy", { status: 429 });
    const slug = path.split("/")[2] ?? "";
    if (path === "/templates")
      return Response.json({
        data: slugs.map(about),
        pagination: { page: 1, limit: 100, total: slugs.length, totalPages: 1 },
      });
    if (!templates[slug]) return new Response("missing", { status: 404 });
    if (path.startsWith("/templates/")) return Response.json(about(slug));
    return new Response(
      path.endsWith(".toml") ? CONFIG : (templates[slug].compose ?? PLAIN),
    );
  }) as typeof fetch;
  const restore = () => {
    globalThis.fetch = real;
    delete process.env.DEPLO_TEMPLATES_API_URL;
  };
  return { restore, asked, down };
}
