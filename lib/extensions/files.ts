import "server-only";

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, isAbsolute } from "node:path";

import { checkPackage } from "@deplocloud/sdk/package";

import { dataDir } from "../data-dir";
import { newId } from "../ids";
import { checkProfilePackage } from "./signing-keys";

// The package as uploaded, kept beside its unpacked files: a Deplo move carries this one file.
export const PACKAGE_FILE = "package.depx";

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export const extensionsDir = () => join(dataDir(), "extensions");
export const stagedRoot = () => join(extensionsDir(), "staged");

/** Where a packaged file is served: the version in the path lets browsers cache it for good. */
export const assetUrl = (id: string, version: string, path: string) =>
  `/api/extensions/${id}/ui/${version}/${path}`;

export function installationDir(id: string): string {
  if (!SAFE_ID.test(id) || id === "staged")
    throw new Error("That extension is named in a way Deplo never writes.");
  return join(extensionsDir(), id);
}

export function stagedDir(stagedId: string): string | null {
  return SAFE_ID.test(stagedId) ? join(stagedRoot(), stagedId) : null;
}

/** Writes the package and its unpacked files into `target`, whole or not at all. */
export async function unpackInto(
  target: string,
  zip: Uint8Array,
  contents: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  const tmp = join(
    /* turbopackIgnore: true */ dirname(target),
    `.${newId("tmp")}`,
  );
  try {
    for (const [path, bytes] of contents) {
      const file = join(/* turbopackIgnore: true */ tmp, path);
      const rel = relative(tmp, file);
      // checkPackage already refused these; this keeps a write outside `tmp` impossible.
      if (!rel || rel.startsWith("..") || isAbsolute(rel))
        throw new Error(`"${path}" is outside the package.`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
    await writeFile(join(tmp, PACKAGE_FILE), zip);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  // The files already there move aside first, and come back if the new ones cannot take their place.
  const old = `${tmp}-old`;
  const had = await rename(target, old).then(
    () => true,
    () => false,
  );
  try {
    await rename(tmp, target);
  } catch (e) {
    if (had) await rename(old, target).catch(() => {});
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  if (had) await rm(old, { recursive: true, force: true }).catch(() => {});
}

/** A Deplo move puts an installation's files back from its package; the `profile`'s one only with a signature this build trusts. */
export async function restoreInstallationFiles(
  id: string,
  zip: Uint8Array,
  profile?: { devKey: string | null },
): Promise<void> {
  const dir = installationDir(id);
  const broken = (why: string) =>
    new Error(`The extension package did not come across whole: ${why}`);
  // Compat was checked where it was installed: it is the same release on both sides of a move.
  const checked = checkPackage(zip, { deploVersion: null });
  if (!checked.ok) throw broken(checked.message);
  if (profile) {
    const signed = checkProfilePackage(zip, profile.devKey, null);
    if ("error" in signed) throw broken(signed.error);
  }
  await mkdir(extensionsDir(), { recursive: true });
  await unpackInto(dir, zip, checked.contents);
}

/** Whether the installation's files are there, and of this version: a move given up may have left older ones. */
export async function installationFilesPresent(
  id: string,
  version: string,
): Promise<boolean> {
  return readFile(join(installationDir(id), "manifest.json")).then(
    (raw) => JSON.parse(new TextDecoder().decode(raw)).version === version,
    () => false,
  );
}

/** Whether the installation's files came from exactly this package. */
export const installedFrom = (id: string, zip: Uint8Array): Promise<boolean> =>
  readFile(join(installationDir(id), PACKAGE_FILE)).then(
    (kept) => kept.equals(zip),
    () => false,
  );
