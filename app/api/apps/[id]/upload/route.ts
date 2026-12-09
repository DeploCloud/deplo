import { type NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getDb } from "@/lib/db/client";
import { deployments as deploymentsTable } from "@/lib/db/schema/control-plane/deployments";
import { getAppById } from "@/lib/data/apps/listing";
import { setAppUpload } from "@/lib/data/apps/settings";
import { requireAppCapability } from "@/lib/data/node-access";
import {
  storeUpload,
  pruneUploads,
  archiveExt,
  MAX_UPLOAD_BYTES,
  ARCHIVE_TOO_LARGE,
} from "@/lib/deploy/upload";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { currentLocale } from "@/lib/i18n/request-locale";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";
import { translateError } from "@/lib/i18n/user-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uploadsInFlight = new Set<string>();

export const POST = withRequestLocale(async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/upload">,
) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  if (isCrossSite(request)) return crossSiteRefused();

  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  const project = await getAppById(appId);
  if (!project) return errorResponse("apps.notFound", 404);

  try {
    // Gate BEFORE any bytes hit disk: setAppUpload re-checks deploy only once the whole stream is written.
    await requireAppCapability(appId, "deploy_apps");
  } catch (err) {
    const message =
      userFacingMessage(err) ??
      translateError(currentLocale(), "routes.deployPermission");
    return Response.json({ error: message }, { status: 403 });
  }

  const inFlightRows = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.appId, appId),
        inArray(deploymentsTable.status, ["queued", "building"]),
      ),
    )
    .limit(1);
  if (inFlightRows.length > 0) {
    return errorResponse("routes.deployRunning", 409);
  }

  if (uploadsInFlight.has(appId)) {
    return errorResponse("routes.uploadRunning", 409);
  }
  uploadsInFlight.add(appId);
  try {
    const filename =
      request.headers.get("x-upload-filename")?.trim() || "archive.tar.gz";
    const ext = archiveExt(filename);
    if (!ext) {
      return errorResponse("routes.unsupportedArchive", 415);
    }

    const declared = Number(request.headers.get("content-length") || "0");
    if (declared > MAX_UPLOAD_BYTES) {
      return errorResponse("routes.archiveTooLarge", 413);
    }

    let upload;
    try {
      upload = await storeUpload({ appId, filename, ext, body: request.body });
    } catch (err) {
      if (err instanceof Error && err.message === ARCHIVE_TOO_LARGE) {
        return errorResponse("routes.archiveTooLarge", 413);
      }
      return errorResponse("routes.uploadFailed", 500);
    }

    if (upload.size === 0) {
      await pruneUploads(appId, project.upload?.id ?? "").catch(() => {});
      return errorResponse("routes.emptyArchive", 400);
    }

    try {
      await setAppUpload(appId, upload);
    } catch {
      await pruneUploads(appId, project.upload?.id ?? "").catch(() => {});
      return errorResponse("routes.uploadFailed", 500);
    }
    await pruneUploads(appId, upload.id).catch(() => {});

    return Response.json({
      ok: true,
      upload: {
        filename: upload.filename,
        size: upload.size,
        uploadedAt: upload.uploadedAt,
      },
    });
  } finally {
    uploadsInFlight.delete(appId);
  }
});
