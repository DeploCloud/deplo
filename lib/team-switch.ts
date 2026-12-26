const RESOURCE_ROUTES: ReadonlyArray<{ base: string; fallback: string }> = [
  { base: "/storage/databases", fallback: "/storage" },
  { base: "/apps", fallback: "/" },
  { base: "/projects", fallback: "/" },
  { base: "/settings/members", fallback: "/settings/members" },
  { base: "/settings/roles", fallback: "/settings/roles" },
];

export function teamSwitchDestination(pathname: string): string {
  const path = pathname.split("?")[0].split("#")[0] || "/";
  const clean =
    path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

  if (clean === "/settings/roles/new") return clean;
  for (const route of RESOURCE_ROUTES) {
    if (clean === route.base || clean.startsWith(route.base + "/")) {
      return route.fallback;
    }
  }
  return clean;
}
