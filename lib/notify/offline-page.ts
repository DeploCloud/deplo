import type { Locale } from "../i18n/locales";

// A page on pause: this HTML ships alone, so the drawing takes its colours from the style above it.
const ART = `<svg viewBox="36 20 168 126" width="270" fill="none" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<rect class="f" x="40" y="24" width="160" height="100" rx="7"/><path class="l" d="M40 38h160"/>
<g class="d"><circle cx="49" cy="31.2" r="1.8"/><circle cx="56" cy="31.2" r="1.8"/><circle cx="63" cy="31.2" r="1.8"/></g>
<rect class="p" x="80" y="27.5" width="76" height="7" rx="3.5"/>
<path class="l" stroke-dasharray="3 3.5" d="M66 52h36a4 4 0 0 1 4 4v36a4 4 0 0 1-4 4H66a4 4 0 0 1-4-4V56a4 4 0 0 1 4-4zM118 58h60M118 70h46M118 82h54"/>
<path class="l" d="M40 142h160"/><circle class="p" cx="120" cy="112" r="21" style="stroke:none"/>
<g stroke="var(--w)"><circle class="p" cx="120" cy="112" r="17"/><path stroke-width="2" d="M114.5 105v14M125.5 105v14"/></g>
</svg>`;

// The page goes away by itself. An app on plain HTTP is only back there, and the proxy sent the visitor to https.
const retry = (url: string | null) =>
  url === null
    ? ""
    : `\n<meta http-equiv="refresh" content="15${url.startsWith("http:") ? `;url=${url}/` : ""}">`;

// A suspended or closing service's page is one neutral line: no drawing, no name, no logo, no reason.
export function offlinePageHtml(
  title: string,
  body: string | null,
  locale: Locale,
  url: string | null = null,
): string {
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">${retry(url)}
<title>${title}</title>
<style>
:root { color-scheme: light dark; --p: #0b0b0d; --f: #161618; --l: #38383b; --w: #f5a623; }
svg { display: block; margin: 0 auto 32px; max-width: 100%; height: auto; }
.f { fill: var(--f); } .p { fill: var(--p); } .d { fill: var(--l); }
.f, .l, svg > .p { stroke: var(--l); }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--p); color: #fafafa; }
main { max-width: 32rem; text-align: center; }
h1 { font-size: 1.375rem; font-weight: 600; margin: 0 0 8px; }
p { margin: 0 auto; max-width: 21rem; text-wrap: balance; color: #a1a1aa; }
@media (prefers-color-scheme: light) {
  :root { --p: #fafafa; --f: #f0f0f1; --l: #cfcfd2; --w: #a35200; }
  body { color: #18181b; }
  p { color: #52525b; }
}
</style>
</head>
<body><main>${body ? ART : ""}<h1>${title}</h1>${body ? `<p>${body}</p>` : ""}</main></body>
</html>
`;
}
