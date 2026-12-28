import {
  hostnameIsSuspended,
  hostnameServedAt,
} from "@/lib/data/domains/hostname-claim";
import { OFFLINE_PAGE_HEADER } from "@/lib/deploy/cloudflare";
import { negotiateLocale, type Locale } from "@/lib/i18n/locales";
import { whiteLabeled } from "@/lib/branding/current";
import { refreshBrand } from "@/lib/data/branding/store";
import { instanceLocale, notifyText } from "@/lib/notify/text";
import { offlinePageHtml as page } from "@/lib/notify/offline-page";

// The proxy's last-resort route: every address Deplo holds lands here when no app's
// own router is up. https://deplo.build/docs/guides/networking/domains-and-https
export async function GET(request: Request) {
  const host = request.headers.get("host") ?? "";
  const url = await hostnameServedAt(host).catch(() => "");
  const served = url !== null;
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
        url,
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
  url: string | null,
): string {
  return page(
    notifyText(locale, `${copy}.title`),
    notifyText(locale, `${copy}.${neutral ? "neutral" : "body"}`),
    locale,
    url,
  );
}
