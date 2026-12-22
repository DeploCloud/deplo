"use client";

import * as React from "react";
import type {
  DropdownMessage,
  InitMessage,
  ResultMessage,
  ThemeMessage,
} from "@deplocloud/sdk/ui";
import { PROTOCOL_VERSION } from "@deplocloud/sdk/ui";

import { useBrand } from "@/components/brand/brand-provider";
import { useTheme } from "@/components/theme-provider";
import { useRouter } from "@/lib/nav";
import type { ExtensionPageLink } from "@/lib/data/extension-pages";
import { callFunction, fetchToken, type Token } from "./call-client";
import { ExtensionDropdown } from "./extension-dropdown";
import {
  asCall,
  asDropdown,
  asNavigate,
  connectPort,
  pageError,
  readTheme,
} from "./shell-protocol";

/** A page's address in the panel, with the app a slot opened it for. */
export const pageHref = (page: ExtensionPageLink, appId?: string) =>
  appId ? `${page.href}?app=${encodeURIComponent(appId)}` : page.href;

// Renewed two minutes before its ten run out, so a call never leaves with a stale one.
const RENEW_BEFORE_MS = 2 * 60_000;

/** The frame of an extension page and the panel's side of its channel: it holds the token, the page never does. */
export function ExtensionShell({
  installationId,
  frameUrl,
  title,
  lang,
  messages,
  initialToken,
  pages,
  appId,
  onNavigate,
}: {
  installationId: string;
  frameUrl: string;
  title: string;
  lang: string;
  messages: Record<string, string>;
  initialToken: Token;
  pages: readonly ExtensionPageLink[];
  // The app whose page the person came from, when a slot opened this one.
  appId?: string;
  // Without one the panel itself goes to the page.
  onNavigate?: (page: ExtensionPageLink) => void;
}) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const port = React.useRef<MessagePort | null>(null);
  const token = React.useRef(initialToken);
  const [dropdown, setDropdown] = React.useState<{
    message: DropdownMessage;
    from: MessagePort;
  } | null>(null);
  const brand = useBrand();
  const { resolvedTheme } = useTheme();
  const mode = React.useRef(resolvedTheme);
  const router = useRouter();
  const go =
    onNavigate ??
    ((page: ExtensionPageLink) => router.push(pageHref(page, appId)));
  const navigate = React.useRef(go);
  React.useEffect(() => {
    navigate.current = go;
  });

  const renew = React.useCallback(async (): Promise<boolean> => {
    const fresh = await fetchToken(installationId);
    if (fresh) token.current = fresh;
    return !!fresh;
  }, [installationId]);

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const wait = token.current.expiresAt - RENEW_BEFORE_MS - Date.now();
      timer = setTimeout(
        () => void renew().finally(schedule),
        Math.max(wait, 30_000),
      );
    };
    schedule();
    return () => clearTimeout(timer);
  }, [renew]);

  const call = React.useCallback(
    (fn: string, input: unknown) =>
      callFunction(installationId, fn, input, async (again) =>
        again && !(await renew()) ? null : token.current.token,
      ),
    [installationId, renew],
  );

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const received = connectPort(event, frame.current?.contentWindow);
      if (!received) return;
      port.current?.close();
      port.current = received;
      received.onmessage = ({ data }) => {
        const page = asNavigate(data, pages);
        if (page) return navigate.current(page);
        const message = asDropdown(data);
        if (message) return setDropdown({ message, from: received });
        const c = asCall(data);
        if (!c) return;
        void call(c.fn, c.input).then(
          (value) =>
            received.postMessage({
              type: "result",
              id: c.id,
              ok: true,
              value,
            } satisfies ResultMessage),
          (error: unknown) =>
            received.postMessage({
              type: "result",
              id: c.id,
              ok: false,
              error: pageError(error),
            } satisfies ResultMessage),
        );
      };
      const dark = mode.current === "dark";
      const logo = dark ? brand.logoDark : brand.logoLight;
      received.postMessage({
        type: "init",
        v: PROTOCOL_VERSION,
        lang,
        theme: readTheme(document.documentElement, mode.current),
        brand: {
          name: brand.name,
          ...(logo ? { logoUrl: new URL(logo, location.origin).href } : {}),
        },
        messages,
        ...(appId ? { appId } : {}),
        dropdowns: true,
      } satisfies InitMessage);
    };
    window.addEventListener("message", onMessage);
    // Loaded only once someone listens: a page that connects before hydration would wait in vain.
    if (frame.current && !frame.current.getAttribute("src"))
      frame.current.src = frameUrl;
    return () => window.removeEventListener("message", onMessage);
  }, [appId, brand, call, frameUrl, lang, messages, pages]);

  React.useEffect(() => {
    mode.current = resolvedTheme;
    port.current?.postMessage({
      type: "theme",
      theme: readTheme(document.documentElement, resolvedTheme),
    } satisfies ThemeMessage);
  }, [resolvedTheme]);

  React.useEffect(() => () => port.current?.close(), []);

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-clip">
      <iframe
        ref={frame}
        title={title}
        sandbox="allow-scripts"
        className="min-h-0 w-full flex-1 border-0 bg-transparent"
      />
      {dropdown && (
        <ExtensionDropdown
          key={dropdown.message.id}
          message={dropdown.message}
          onClose={(value) => {
            setDropdown(null);
            dropdown.from.postMessage({
              type: "result",
              id: dropdown.message.id,
              ok: true,
              value,
            } satisfies ResultMessage);
          }}
          onFocusBack={() => {
            // The page may have taken it already, on its <select>: asking again would drop that.
            if (document.activeElement !== frame.current)
              frame.current?.focus();
          }}
        />
      )}
    </div>
  );
}
