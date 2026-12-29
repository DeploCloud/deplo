import { extensionAsset, PAGE_CSP } from "@/lib/data/extensions/pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// No session on purpose: the sandboxed frame has an opaque origin, so its requests carry no cookie.
export async function GET(
  request: Request,
  ctx: RouteContext<"/api/extensions/[id]/ui/[[...path]]">,
) {
  const { id, path = [] } = await ctx.params;
  const asset = await extensionAsset(
    id,
    path,
    new URL(request.url).searchParams.get("mode") === "dark",
  );
  if (!asset)
    return new Response(null, {
      status: 404,
      headers: { "Content-Security-Policy": PAGE_CSP },
    });
  return new Response(asset.body, {
    headers: {
      "Content-Type": asset.type,
      "Content-Security-Policy": PAGE_CSP,
      // The wrapper names the current version's files; each file's URL carries its version.
      "Cache-Control": path.length
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      "X-Content-Type-Options": "nosniff",
      // A module script from an opaque origin is a CORS request.
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}
