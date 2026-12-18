import { type NextRequest } from "next/server";
import { LIMITS } from "@deplocloud/sdk/package";

import { getCurrentUser } from "@/lib/auth/current-user";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { requireExperimentalFeature } from "@/lib/data/experimental-features/settings";
import { stageExtensionPackage } from "@/lib/data/extension-packages";
import { safeMessage } from "@/lib/graphql/mask-error";
import { readBytesCapped } from "@/lib/http/body-cap";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";
import { requireInstanceAdmin } from "@/lib/membership";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Room for the multipart boundary and headers around a package at the limit.
const MULTIPART_SLACK = 64 * 1024;
const MB = LIMITS.archive / 1024 / 1024;

// One .depx in the `package` field; the install checks answer with { check, message }.
export const POST = withRequestLocale(async function POST(
  request: NextRequest,
) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  if (isCrossSite(request)) return crossSiteRefused();
  if (!(await getCurrentUser())) return errorResponse("auth.unauthorized", 401);

  try {
    // Before reading a byte; stageExtensionPackage checks both again.
    await requireInstanceAdmin();
    await requireExperimentalFeature("extensions");
  } catch (err) {
    return Response.json({ error: safeMessage(err) }, { status: 403 });
  }

  const tooLarge = () =>
    Response.json(
      { check: "size", message: `the archive is over ${MB} MB` },
      { status: 413 },
    );
  const body = await readBytesCapped(request, LIMITS.archive + MULTIPART_SLACK);
  if (!body) return tooLarge();

  let files: File[];
  try {
    const form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
    files = form.getAll("package").filter((v): v is File => v instanceof File);
  } catch {
    return errorResponse("routes.noFile", 400);
  }
  if (files.length !== 1) return errorResponse("routes.noFile", 400);
  if (files[0].size > LIMITS.archive) return tooLarge();

  try {
    const result = await stageExtensionPackage(
      new Uint8Array(await files[0].arrayBuffer()),
    );
    if (result.ok) return Response.json(result.staged);
    return Response.json(
      { check: result.check, message: result.message },
      { status: result.conflict ? 409 : 422 },
    );
  } catch (err) {
    return Response.json({ error: safeMessage(err) }, { status: 500 });
  }
});
