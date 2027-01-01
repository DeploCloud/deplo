import "server-only";

import { connectAgent } from "../../infra/agent-client/connect";
import { DeploTooOldError } from "../../migration/deplo/client";
import { blocker, type Note } from "../../migration/note";
import { sourceClient, type SourceCredential } from "../../migration/source";
import { checkImageExists } from "../../registry/client";
import type { SourceService } from "./source-tree";
import { reason, reportText } from "../../migration/report-text";

// An image no registry has was built or loaded on the old server itself, so it goes with the app.
export async function landSourceImage(
  c: SourceCredential,
  svc: SourceService,
  app: { serverId: string },
  image: string,
  notes: Note[],
): Promise<void> {
  const exportImage = sourceClient(c).dataExport?.exportImage;
  if (!exportImage) return;
  if ((await checkImageExists(image)).status !== "absent") return;
  // The server here may only say the stream broke; what the source answered is the reason.
  let refused: unknown = null;
  const chunks = (async function* () {
    try {
      yield* exportImage({ kind: svc.kind, id: svc.id }, image);
    } catch (e) {
      refused = e;
      throw e;
    }
  })();
  try {
    const dest = await connectAgent(app.serverId);
    try {
      const res = await dest.importImage(image, chunks);
      if (!res.ok) throw new Error(res.error || reportText("reason.none"));
    } finally {
      dest.close();
    }
    notes.push(reportText("image.copied", { image }));
  } catch (e) {
    const why = refused ?? e;
    notes.push(
      blocker(
        why instanceof DeploTooOldError
          ? reportText("image.tooOld", { image })
          : reportText("image.notCopied", { image, error: reason(why) }),
      ),
    );
  }
}
