import type { Locale } from "../i18n/locales";

// A suspended or closing service's page is one neutral line: no name, no logo, no reason.
export function offlinePageHtml(
  title: string,
  body: string | null,
  locale: Locale,
): string {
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
