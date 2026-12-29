import "server-only";

import { extensionsStoppedByUpdate } from "../extensions/compat";
import { requireInstanceAdmin } from "../membership";
import { openRelease } from "../updates/release-notes";
import { bareVersion } from "../version";
import { readAutoUpdateStatus } from "./auto-updates";
import { savedRead } from "./deplo-github";
import { strandedByPanelUpdate } from "./servers/stranded-servers";
import { listUpdateLog } from "./update-log";
import { lastRefusedUpdate } from "./update-stops/refused";
import { getUpdateInfo, listDeploReleases } from "./updates";

// What's new reads three releases at most; the others' notes come with the page's own check.
const WITH_NOTES = 3;

/** The Updates page from saved copies alone, so it opens filled in. Null when one was never read. */
export async function savedUpdates() {
  await requireInstanceAdmin();
  const read = savedRead();
  const info = await getUpdateInfo(read);
  const next = info.next && bareVersion(info.next);
  const [
    changelog,
    automatic,
    refused,
    log,
    strandedServers,
    strandedExtensions,
  ] = await Promise.all([
    listDeploReleases(read),
    readAutoUpdateStatus(info),
    lastRefusedUpdate(),
    listUpdateLog(),
    next ? strandedByPanelUpdate(next, read) : [],
    next ? extensionsStoppedByUpdate(next, read) : [],
  ]);
  if (read.saved.missed) return null;
  const first = openRelease(changelog.releases);
  return {
    updateInfo: {
      ...info,
      automatic,
      lastRefusedUpdate: refused,
      strandedServers,
      strandedExtensions,
    },
    deploChangelog: {
      error: changelog.error,
      releases: changelog.releases.map((r, i) =>
        i >= first && i < first + WITH_NOTES ? r : { ...r, body: "" },
      ),
    },
    deploUpdateLog: log
      .slice(0, 20)
      .map(({ outcome, finishedAt }) => ({ outcome, finishedAt })),
  };
}
