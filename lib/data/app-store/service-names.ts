import "server-only";

import { isMap, isScalar, type Scalar, type YAMLMap } from "../../yaml";
import { applyServiceRenames } from "../../migration/map/compose-rename";
import {
  readComposeDoc,
  serviceLikeMaps,
  stringScalar,
} from "../../migration/map/compose-yaml";

function names(
  compose: string,
): { services: string[]; hosts: string[] } | null {
  const doc = readComposeDoc(compose);
  if (!doc) return null;
  const root = doc.contents as YAMLMap;
  const services = root.get("services", true);
  if (!isMap(services)) return null;
  return {
    services: services.items
      .filter((i) => isScalar(i.key))
      .map((i) => String((i.key as Scalar).value)),
    hosts: serviceLikeMaps(root)
      .map(({ map }) => stringScalar(map, "hostname")?.value)
      .filter((h): h is string => typeof h === "string")
      .map((h) => h.trim()),
  };
}

/** What this App calls each service of the release it runs, matched by position; null when they are not the same stack. */
export function serviceRenames(
  release: string,
  mine: string,
): Map<string, string> | null {
  const from = names(release);
  const to = names(mine);
  if (
    !from ||
    !to ||
    from.services.length !== to.services.length ||
    from.hosts.length !== to.hosts.length
  )
    return null;
  const renames = new Map<string, string>();
  const pair = (a: string, b: string) => {
    if (a !== b) renames.set(a.toLowerCase(), b);
  };
  from.services.forEach((name, i) => pair(name, to.services[i]!));
  from.hosts.forEach((name, i) => pair(name, to.hosts[i]!));
  return renames;
}

/** Whether a compose is that release's, service names aside. */
export function sameStack(release: string, mine: string): boolean {
  if (release === mine) return true;
  const renames = serviceRenames(release, mine);
  return Boolean(
    renames?.size && applyServiceRenames(release, renames) === mine,
  );
}
