import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

import { pinnedBinaryUpstream } from "@/lib/agent/release";
import { devAgentFile } from "@/lib/data/developer-mode/agent-build";

// A server asks Deplo for the pinned agent and leader and is sent to GitHub: streaming the binary through Deplo's
// own address (behind Cloudflare) clogged the panel for everyone on that path. Only a build of its own is streamed.
export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/agent/release/[file]">,
) {
  const { file } = await ctx.params;
  const built = devAgentFile(file);
  if (built)
    return new Response(
      Readable.toWeb(createReadStream(built)) as ReadableStream,
      {
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "no-store",
        },
      },
    );
  const upstream = await pinnedBinaryUpstream(file);
  if (!upstream) return new Response("Not found", { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { location: upstream, "cache-control": "no-store" },
  });
}
