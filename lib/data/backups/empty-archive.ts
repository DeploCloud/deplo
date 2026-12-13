import "server-only";

import { gunzipSync } from "node:zlib";

import { tarEntries } from "../../infra/tar-stream";
import { openArtifactDownload } from "../backup-transport";
import type { DestinationWithSecrets } from "../destinations/credentials";

// An App's archive this small is read back whole; a bigger one holds data by its size alone.
export const READ_BACK_MAX_BYTES = 64 * 1024;

export const emptyArchiveMessage = (label: string) =>
  `its archive holds no file of ${label}'s data, so it is not a backup`;

/** Whether an App's archive holds a file of its volumes. */
export async function archiveHoldsData(
  creds: DestinationWithSecrets,
  viaServerId: string,
  objectKey: string,
  sha256: string,
): Promise<boolean> {
  const dl = await openArtifactDownload(creds, viaServerId, objectKey, sha256);
  const parts: Buffer[] = [];
  try {
    for await (const c of dl.chunks) parts.push(c);
  } finally {
    dl.close();
  }
  const tar = gunzipSync(Buffer.concat(parts));
  for await (const e of tarEntries(
    (async function* () {
      yield tar;
    })(),
  ))
    if (e.name.startsWith("volumes/")) return true;
  return false;
}
