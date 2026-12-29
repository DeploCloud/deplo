import { type NextRequest } from "next/server";

import { serverErrorText } from "@/lib/infra/server-health";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isCrossSite, crossSiteRefused } from "@/lib/http/same-origin";
import { prepareUploadRestore } from "@/lib/data/backups/upload-restore";
import { inTeamOf } from "@/lib/data/teams/resource-team";
import { statusForBackupError } from "@/lib/backups/http-status";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { safeMessage } from "@/lib/graphql/mask-error";
import { currentLocale } from "@/lib/i18n/request-locale";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = withRequestLocale(async function POST(
  request: NextRequest,
) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const appId = request.nextUrl.searchParams.get("app");
  const databaseId = request.nextUrl.searchParams.get("database");
  if (Boolean(appId) === Boolean(databaseId)) {
    return errorResponse("routes.restoreTarget", 400);
  }
  if (!request.body) {
    return errorResponse("routes.noFile", 400);
  }

  let restore: Awaited<ReturnType<typeof prepareUploadRestore>>;
  try {
    const upload: Parameters<typeof prepareUploadRestore>[0] = {
      kind: appId ? "app" : "database",
      targetId: (appId ?? databaseId)!,
      recoveryKey: request.headers.get("x-recovery-key") ?? "",
      body: request.body,
    };
    restore = await inTeamOf(upload.kind, upload.targetId, () =>
      prepareUploadRestore(upload),
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return Response.json(
      { error: safeMessage(e) },
      { status: statusForBackupError(message) },
    );
  }

  const events = restore.events;
  // The stream is read after this handler returns, outside its locale.
  const locale = currentLocale();
  const encoder = new TextEncoder();
  const line = (value: unknown) => encoder.encode(`${JSON.stringify(value)}\n`);

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await events.next();
        if (next.done) {
          controller.close();
          return;
        }
        const event = next.value;
        controller.enqueue(
          event.result
            ? line({ ok: event.result.ok, error: event.result.error })
            : line({
                level: event.log?.level ?? "info",
                text: event.log?.text ?? "",
              }),
        );
      } catch (e) {
        controller.enqueue(
          line({
            ok: false,
            error: serverErrorText(e, locale),
          }),
        );
        controller.close();
      }
    },
    cancel() {
      void restore.abandon();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
});
