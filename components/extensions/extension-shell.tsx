"use client";

import * as React from "react";
import type {
  DownloadFile,
  DropdownMessage,
  InitMessage,
  ResultMessage,
  ThemeMessage,
} from "@deplocloud/sdk/ui";
import { PROTOCOL_VERSION } from "@deplocloud/sdk/ui";

import { useBrand } from "@/components/brand/brand-provider";
import { useTheme } from "@/components/theme-provider";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/lib/nav";
import type { ExtensionPageLink } from "@/lib/data/extensions/pages";
import { cn } from "@/lib/utils";
import { callFunction, fetchToken, type Token } from "./call-client";
import { ExtensionDropdown } from "./extension-dropdown";
import { pageHref, type SlotTarget } from "./page-href";
import {
  asCall,
  asDownload,
  asDropdown,
  asNavigate,
  asOpen,
  connectPort,
  frameSrc,
  oncePerGesture,
  pageError,
  readTheme,
} from "./shell-protocol";

// Renewed two minutes before its ten run out, so a call never leaves with a stale one.
const RENEW_BEFORE_MS = 2 * 60_000;

// One for the tab: a page that opens another could spend the same click twice.
const mayAct = oncePerGesture();

// A click in the frame makes the panel active too, sandboxed or not; the focus says it was in the frame.
const clickedIn = (frame: HTMLIFrameElement | null) =>
  frame !== null &&
  document.activeElement === frame &&
  navigator.userActivation?.isActive === true;

function saveFile({ name, type, text }: DownloadFile) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The frame of an extension page and the panel's side of its channel: it holds the token, the page never does. */
export function ExtensionShell({
  installationId,
  frameUrl,
  title,
  lang,
  messages,
  initialToken,
  pages,
  target,
  query,
  onNavigate,
}: {
  installationId: string;
  frameUrl: string;
  title: string;
  lang: string;
  messages: Record<string, string>;
  initialToken: Token;
  pages: readonly ExtensionPageLink[];
  // What the person came from, when a slot opened this page.
  target?: SlotTarget;
  // The query of the address that shows the page; a dialog has none.
  query?: Record<string, string>;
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
  // A browser paints a frame white until its page says it is dark too, so it stays unseen until then.
  const [shown, setShown] = React.useState(false);
  const brand = useBrand();
  const { resolvedTheme } = useTheme();
  const mode = React.useRef(resolvedTheme);
  const { appId, deploymentId, databaseId } = target ?? {};
  const sent = React.useMemo<SlotTarget>(
    () => ({
      ...(appId ? { appId } : {}),
      ...(deploymentId ? { deploymentId } : {}),
      ...(databaseId ? { databaseId } : {}),
    }),
    [appId, deploymentId, databaseId],
  );
  const router = useRouter();
  const go =
    onNavigate ??
    ((page: ExtensionPageLink) => router.push(pageHref(page, target)));
  const navigate = React.useRef(go);
  const open = React.useRef(router.push);
  React.useEffect(() => {
    navigate.current = go;
    open.current = router.push;
  });

  const renew = React.useCallback(async (): Promise<boolean> => {
    const fresh = await fetchToken(installationId).catch(() => null);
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
        const path = asOpen(data, location.origin);
        const file = asDownload(data);
        if (path || file) {
          if (!mayAct(clickedIn(frame.current))) return;
          return path ? open.current(path) : saveFile(file!);
        }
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
        ...sent,
        query: query ?? {},
        dropdowns: true,
      } satisfies InitMessage);
      setShown(true);
    };
    window.addEventListener("message", onMessage);
    // Loaded only once someone listens: a page that connects before hydration would wait in vain.
    if (frame.current && !frame.current.getAttribute("src"))
      frame.current.src = frameSrc(frameUrl, mode.current);
    return () => window.removeEventListener("message", onMessage);
  }, [sent, brand, call, frameUrl, lang, messages, pages, query]);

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
        // Loaded is enough, so a page that never connects is still seen.
        onLoad={(e) => e.currentTarget.getAttribute("src") && setShown(true)}
        className={cn(
          "min-h-0 w-full flex-1 border-0 bg-transparent",
          !shown && "opacity-0",
        )}
      />
      {!shown && (
        <div aria-busy className="absolute inset-0 grid place-items-center">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      )}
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
