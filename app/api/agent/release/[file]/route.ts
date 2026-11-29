import { pinnedBinaryUpstream } from "@/lib/agent/release";

// A server asks Deplo for the pinned agent and leader and is sent to GitHub: streaming the binary through Deplo's
// own address (behind Cloudflare) clogged the panel for everyone on that path. Only pinned binaries, never another URL.
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/agent/release/[file]">,
) {
  const { file } = await ctx.params;
  const upstream = await pinnedBinaryUpstream(file);
  if (!upstream) return new Response("Not found", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { location: upstream, "cache-control": "no-store" },
  });
}
