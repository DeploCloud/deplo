"use client";

import * as React from "react";
import type {
  InitMessage,
  ResultMessage,
  ThemeMessage,
} from "@deplocloud/sdk/ui";
import { PROTOCOL_VERSION } from "@deplocloud/sdk/ui";
import { toast } from "sonner";

import { useBrand } from "@/components/brand/brand-provider";
import { useTheme } from "@/components/theme-provider";
import { useRouter } from "@/lib/nav";
import { TEAM_HEADER, teamSlugFromPath } from "@/lib/team-path";
import type { CallAnswer, ExtensionPageLink } from "@/lib/data/extension-pages";
import {
  asCall,
  asNavigate,
  connectPort,
  pageError,
  readTheme,
} from "./shell-protocol";

interface Token {
  token: string;
  expiresAt: number;
}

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
    const slug = teamSlugFromPath(location.pathname);
    const res = await fetch(`/api/extensions/${installationId}/token`, {
      method: "POST",
      headers: slug ? { [TEAM_HEADER]: slug } : {},
    }).catch(() => null);
    if (!res?.ok) return false;
    token.current = (await res.json()) as Token;
    return true;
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
    async (fn: string, input: unknown): Promise<unknown> => {
      const send = () =>
        fetch(`/api/extensions/${installationId}/call`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: token.current.token, fn, input }),
        }).catch(() => null);
      let res = await send();
      // An expired token is renewed once; the page never hears of it.
      if (res?.status === 401 && (await renew())) res = await send();
      if (!res) throw { code: "UNAVAILABLE", message: "Deplo did not answer." };
      const answer = (await res.json().catch(() => null)) as CallAnswer | null;
      for (const t of answer?.toasts ?? []) toast[t.kind](t.message);
      if (answer?.ok) return answer.value;
      throw res.status === 401
        ? { code: "FORBIDDEN", message: "The page's access expired." }
        : answer?.error;
    },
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
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-scripts"
      className="min-h-0 w-full flex-1 border-0 bg-transparent"
    />
  );
}
