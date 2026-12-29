/** Given person by person to change an extension's settings; a manifest's own names have one dot less, so none can claim it. */
export const settingsPermission = (slug: string): string =>
  `ext.${slug}.settings.write`;

/** The nav's word for an instance admin, or who holds it on at least one extension: the shell only, never a check. */
export const EXTENSION_SETTINGS_NAV = "extension_settings";
