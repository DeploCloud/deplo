const DEFAULT_TEMPLATES_API_URL = "https://templates.deplo.build";

export function templatesApiBase(): string {
  return (
    process.env.DEPLO_TEMPLATES_API_URL || DEFAULT_TEMPLATES_API_URL
  ).replace(/\/+$/, "");
}

/** Whether the admin pointed this Deplo at another catalog, which may sign nothing. */
export function hasOwnCatalog(): boolean {
  return templatesApiBase() !== DEFAULT_TEMPLATES_API_URL;
}
