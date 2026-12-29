import { runWithIdentity } from "@/lib/auth/request-context";
import { TEAM_HEADER, TeamUnavailableError } from "@/lib/team-path";
import {
  checkWorkloadData,
  exportFailureStatus,
  openAppImage,
  openAppUpload,
  openDatabaseDump,
  openWorkloadData,
  type WorkloadRef,
} from "@/lib/data/migration-export/data-stream";
import { authenticateToken } from "@/lib/data/tokens/authenticate";
import { safeMessage, userFacingMessage } from "@/lib/graphql/mask-error";
import { readJsonCapped } from "@/lib/http/body-cap";
import { streamFrom } from "@/lib/http/iterator-stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ExportRequest extends WorkloadRef {
  volume?: string;
  hostPath?: string;
  allowFile?: boolean;
  check?: string[];
  upload?: boolean;
  image?: string;
  dump?: boolean;
  recipient?: string;
}

function refused(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

const bytes = (b: Buffer) => new Uint8Array(b);

// Another Deplo reading one of this team's volumes for a migration (ADR-0034). The data layer owns every gate.
export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const raw = /^bearer /i.test(header) ? header.slice(7).trim() : "";
  let principal;
  try {
    principal = raw
      ? await authenticateToken(raw, request.headers.get(TEAM_HEADER))
      : null;
  } catch (e) {
    if (e instanceof TeamUnavailableError) return refused(e.message, 403);
    // A database that does not answer is not a bad token: the other Deplo tries again.
    return refused(safeMessage(e), userFacingMessage(e) == null ? 500 : 401);
  }
  if (!principal)
    return refused(
      "Missing or invalid API token. Send an `Authorization: Bearer deplo_…` header.",
      401,
    );

  let body: ExportRequest | Response;
  try {
    body = await readJsonCapped<ExportRequest>(request);
  } catch {
    return refused("The body must be JSON.", 400);
  }
  if (body instanceof Response) return body;
  const ref: WorkloadRef = { kind: body.kind, id: String(body.id ?? "") };

  return runWithIdentity(principal, async () => {
    try {
      if (Array.isArray(body.check))
        return Response.json(
          await checkWorkloadData(ref, body.check.map(String)),
        );

      const raw =
        body.upload === true ||
        body.dump === true ||
        typeof body.image === "string";
      const { chunks, close } =
        body.dump === true
          ? await openDatabaseDump(ref, String(body.recipient ?? ""))
          : body.upload === true
            ? await openAppUpload(ref)
            : typeof body.image === "string"
              ? await openAppImage(ref, body.image.trim())
              : await openWorkloadData(ref, {
                  volume: body.volume,
                  hostPath: body.hostPath,
                  allowFile: body.allowFile,
                });
      const it = chunks[Symbol.asyncIterator]();
      let first: IteratorResult<Buffer>;
      try {
        first = await it.next();
      } catch (e) {
        close();
        const message = e instanceof Error ? e.message : String(e);
        return refused(message, exportFailureStatus(e, 502));
      }
      if (first.done) {
        close();
        return new Response(null, { status: 204 });
      }
      return new Response(streamFrom(first.value, it, bytes, close), {
        headers: {
          "Content-Type": raw ? "application/octet-stream" : "application/gzip",
          "Cache-Control": "no-store",
        },
      });
    } catch (e) {
      return refused(
        e instanceof Error ? e.message : String(e),
        exportFailureStatus(e, 403),
      );
    }
  });
}
