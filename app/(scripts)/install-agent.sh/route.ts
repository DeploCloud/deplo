import { renderInstallScript } from "@/lib/agent/install-script";

const SCRIPT_HEADERS = {
  "content-type": "text/x-shellscript; charset=utf-8",
  "cache-control": "no-store",
};

const UNAVAILABLE = `echo "The server agent could not be downloaded: github.com did not answer." >&2
echo "Check that the machine running your panel can reach github.com, then run this command again." >&2
exit 1
`;

export async function GET() {
  const script = await renderInstallScript();
  if (!script) {
    // Still a script, and a 200: the pasted line runs `curl -f`, which shows only the status of an error.
    return new Response(UNAVAILABLE, { headers: SCRIPT_HEADERS });
  }
  return new Response(script, { headers: SCRIPT_HEADERS });
}
