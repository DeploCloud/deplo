import { type NextRequest } from "next/server";

import { serverErrorText } from "@/lib/infra/server-health";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isCrossSite, crossSiteRefused } from "@/lib/http/same-origin";
import { downloadBackupArtifact } from "@/lib/data/backups/download";
import { inTeamOf } from "@/lib/data/teams/resource-team";
import { statusForBackupError } from "@/lib/backups/http-status";
import { currentLocale } from "@/lib/i18n/request-locale";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/backups/[runId]/download">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { runId } = await ctx.params;

  let artifact: Awaited<ReturnType<typeof downloadBackupArtifact>>;
  try {
    artifact = await inTeamOf("backupRun", runId, () =>
      downloadBackupArtifact(runId),
    );
  } catch (e) {
    return Response.json(
      { error: serverErrorText(e, currentLocale()) },
      { status: statusForBackupError(serverErrorText(e)) },
    );
  }

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await artifact.chunks.next();
        if (next.done) {
          controller.close();
          artifact.close();
          return;
        }
        controller.enqueue(new Uint8Array(next.value));
      } catch (e) {
        artifact.close();
        controller.error(e);
      }
    },
    cancel() {
      void artifact.chunks.return(undefined);
      artifact.close();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${artifact.filename}"`,
      ...(artifact.sizeBytes !== null
        ? { "Content-Length": String(artifact.sizeBytes) }
        : {}),
      "Accept-Ranges": "none",
      "Cache-Control": "no-store",
    },
  });
});
