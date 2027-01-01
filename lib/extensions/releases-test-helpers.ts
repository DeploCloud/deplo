import { signPackage } from "@deplocloud/sdk/package";
import type { KeyObject } from "node:crypto";

import { captureFetch } from "../notify/fetch-capture-test-helpers";

const LIST = "https://api.github.com/repos/DeploCloud/extension-hosting/";
const FILE =
  /^https:\/\/github\.com\/DeploCloud\/extension-hosting\/releases\/download\/v(.+)\/hosting\.depx$/;

/** The hosting extension's releases as GitHub answers them; anything else asked is a 500. */
export function fakeReleases() {
  const published = new Map<string, { zip: Uint8Array; prerelease: boolean }>();
  const state = { down: false };
  const capture = captureFetch((url) => {
    if (state.down) throw new TypeError("fetch failed");
    if (url.startsWith(LIST))
      return Response.json(
        [...published].map(([version, { prerelease }]) => ({
          tag_name: `v${version}`,
          prerelease,
          assets: [{ name: "hosting.tgz" }, { name: "hosting.depx" }],
        })),
      );
    const zip = published.get(FILE.exec(url)?.[1] ?? "")?.zip;
    return zip
      ? new Response(Buffer.from(zip))
      : new Response("", { status: 500 });
  });
  return {
    state,
    published,
    restore: capture.restore,
    asked: () => capture.calls.map((c) => c.url),
    downloads: () => capture.calls.flatMap((c) => FILE.exec(c.url)?.[1] ?? []),
    publish(
      version: string,
      zip: Uint8Array,
      { key, prerelease = false }: { key?: KeyObject; prerelease?: boolean },
    ) {
      published.set(version, {
        zip: key ? signPackage(zip, key) : zip,
        prerelease,
      });
    },
  };
}
