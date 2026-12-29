import {
  createHash,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from "node:crypto";

import { LOCALES } from "../i18n/locales";
import type { StoreStep } from "./releases";

export interface TestRelease {
  compose: string;
  config?: string;
  version?: string;
  minDeplo?: string;
  publishedAt?: string;
  auto?: boolean;
  security?: boolean;
  before?: StoreStep[];
  after?: StoreStep[];
}

const sha = (s: string) =>
  `sha256:${createHash("sha256").update(s).digest("hex")}`;

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKey,
    pem: publicKey.export({ type: "spki", format: "pem" }) as string,
  };
};

/** A catalog in memory, signing with a key of its own that this Deplo is told to trust. */
export function fakeCatalog(template = "notes") {
  const keys = pair();
  const files = new Map<string, string>();
  const numbers: number[] = [];
  const base = `/releases/${template}/default`;
  const state = { down: false, asked: [] as string[] };

  const put = (n: number, r: TestRelease, key: KeyObject = keys.privateKey) => {
    const config = r.config ?? "";
    const body = JSON.stringify({
      type: "deplo-store-release",
      template,
      variant: "default",
      release: n,
      version: r.version ?? `${n}.0.0`,
      minDeplo: r.minDeplo ?? "0.9.0",
      publishedAt: r.publishedAt ?? "2026-01-01T00:00:00.000Z",
      auto: r.auto ?? true,
      security: r.security ?? false,
      message:
        r.auto === false
          ? Object.fromEntries(LOCALES.map((l) => [l, `Read this (${l})`]))
          : null,
      steps: { before: r.before ?? [], after: r.after ?? [] },
      files: {
        "docker-compose.yml": sha(r.compose),
        "template.toml": sha(config),
      },
    });
    files.set(`${base}/${n}/release.json`, body);
    files.set(
      `${base}/${n}/release.sig`,
      sign(null, Buffer.from(body), key).toString("base64"),
    );
    files.set(`${base}/${n}/docker-compose.yml`, r.compose);
    files.set(`${base}/${n}/template.toml`, config);
    if (!numbers.includes(n)) numbers.push(n);
    forget();
  };
  const forget = () =>
    delete (globalThis as Record<symbol, unknown>)[
      Symbol.for("deplo.templates.releases")
    ];

  const answer = (url: string): Response => {
    const { pathname } = new URL(url);
    state.asked.push(pathname);
    if (state.down) return new Response("down", { status: 503 });
    if (pathname === "/releases")
      return Response.json({
        releases: numbers.length
          ? [{ template, variant: "default", numbers }]
          : [],
      });
    const body = files.get(pathname);
    return body === undefined
      ? new Response("missing", { status: 404 })
      : new Response(body);
  };

  return {
    keys,
    files,
    numbers,
    state,
    put,
    forget,
    answer,
    /** Points this Deplo at it; the runner puts the env and fetch back after the file. */
    install() {
      process.env.DEPLO_TEMPLATES_PUBLIC_KEY = keys.pem;
      forget();
      globalThis.fetch = (async (input: string | URL) =>
        answer(String(input))) as typeof fetch;
    },
    stranger: pair,
  };
}

/** What the catalog answers for `/templates/notes`. */
export const catalogEntry = {
  name: "Notes",
  slug: "notes",
  logo: null,
  accent: null,
  variants: [
    {
      name: "Default",
      slug: "default",
      shortDescription: "A short description of the app.",
      description: "A long enough description of the app.",
      category: {
        name: "CMS",
        slug: "cms",
        icon: "globe",
        description: "Blogs, sites and the tools around them.",
      },
      developedBy: { label: "Acme", url: "https://example.com" },
      links: { website: "https://example.com" },
      lastUpdate: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      logo: null,
      accent: null,
      images: [],
      files: {
        config: "/files/notes/default/template.toml",
        compose: "/files/notes/default/docker-compose.yml",
      },
    },
  ],
};
