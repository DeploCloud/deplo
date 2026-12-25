import {
  hostnameIsServedHere,
  hostnameIsSuspended,
} from "@/lib/data/domains/hostname-claim";
import { OFFLINE_PAGE_HEADER } from "@/lib/deploy/cloudflare";
import { negotiateLocale, type Locale } from "@/lib/i18n/locales";
import { whiteLabeled } from "@/lib/branding/current";
import { refreshBrand } from "@/lib/data/branding/store";
import { instanceLocale, notifyText } from "@/lib/notify/text";

// The proxy's last-resort route: every address Deplo holds lands here when no app's
// own router is up. https://deplo.build/docs/guides/networking/domains-and-https
export async function GET(request: Request) {
  const host = request.headers.get("host") ?? "";
  const served = await hostnameIsServedHere(host).catch(() => true);
  const suspended =
    served && (await hostnameIsSuspended(host).catch(() => false));
  // A visitor of the address, not a member: their browser's language, else the instance's.
  const locale =
    negotiateLocale(request.headers.get("accept-language")) ??
    (await instanceLocale());
  // DEP-301: a white-labelled instance names neither itself nor Deplo on its customers' domains.
  await refreshBrand();
  const html = suspended
    ? page(notifyText(locale, "offlinePage.unavailable"), null, locale)
    : copyPage(
        served ? "offlinePage.stopped" : "offlinePage.unknown",
        locale,
        whiteLabeled(),
      );
  return new Response(html, {
    status: served ? 503 : 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      [OFFLINE_PAGE_HEADER]: "1",
      ...(served ? { "retry-after": "30" } : {}),
    },
  });
}

export { GET as POST, GET as PUT, GET as PATCH, GET as DELETE };

function copyPage(
  copy: "offlinePage.stopped" | "offlinePage.unknown",
  locale: Locale,
  neutral: boolean,
): string {
  return page(
    notifyText(locale, `${copy}.title`),
    notifyText(locale, `${copy}.${neutral ? "neutral" : "body"}`),
    locale,
  );
}

// A suspended or closing service's page is one neutral line: no name, no logo, no reason.
function page(title: string, body: string | null, locale: Locale): string {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; background: #0b0b0d; color: #fafafa; }
main { max-width: 32rem; text-align: center; }
h1 { font-size: 1.375rem; font-weight: 600; margin: 0 0 8px; }
p { margin: 0; color: #a1a1aa; }
@media (prefers-color-scheme: light) {
  body { background: #fafafa; color: #18181b; }
  p { color: #52525b; }
}
</style>
</head>
<body><main><h1>${title}</h1>${body ? `<p>${body}</p>` : ""}</main></body>
</html>
`;
}
