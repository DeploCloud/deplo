"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { AnimatePresence, type MotionProps } from "motion/react";

import { Button } from "@/components/ui/button";
import { UnsavedChangesGuard } from "@/components/apps/unsaved-changes-guard";
import { useRouter } from "@/lib/nav";
import { describeUserAgent } from "@/lib/auth/user-agent";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/lib/result";
import {
  freshDraft,
  rebaseDraft,
  same,
  saveSections,
  summarize,
  type SectionFlags,
} from "./draft-model";
import { Spinner } from "@/components/ui/spinner";
import { FloatingPill } from "@/components/shared/floating-bar";

type SectionFns = {
  save: () => Promise<boolean>;
  discard: () => void;
  anchor: () => string | undefined;
};

type Api = {
  bind: (id: string, fns: SectionFns) => void;
  set: (id: string, flags: SectionFlags) => void;
  remove: (id: string) => void;
};

type Phase = "idle" | "saving" | "saved";

type State = {
  count: number;
  problems: number;
  phase: Phase;
  shake: number;
  blocked: boolean;
  saveAll: () => void;
  discardAll: () => void;
  showProblem: () => void;
};

const ApiContext = React.createContext<Api | null>(null);
const StateContext = React.createContext<State | null>(null);

export function SaveBarProvider({ children }: { children: React.ReactNode }) {
  const tc = useTranslations("common");
  const router = useRouter();
  const fns = React.useRef(new Map<string, SectionFns>());
  const [flags, setFlags] = React.useState<Record<string, SectionFlags>>({});
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [shake, setShake] = React.useState(0);
  const [blocked, setBlocked] = React.useState(false);
  const [, startTransition] = React.useTransition();

  const api = React.useMemo<Api>(
    () => ({
      bind: (id, f) => void fns.current.set(id, f),
      set: (id, f) =>
        setFlags((prev) => (same(prev[id], f) ? prev : { ...prev, [id]: f })),
      remove: (id) => {
        fns.current.delete(id);
        setFlags((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      },
    }),
    [],
  );

  const { count, problems } = summarize(Object.values(flags));
  const dirtyIds = Object.keys(flags).filter((id) => flags[id].dirty);

  const saveAll = () => {
    if (phase === "saving" || problems > 0 || dirtyIds.length === 0) return;
    const sections = dirtyIds.flatMap((id) => fns.current.get(id) ?? []);
    setPhase("saving");
    void saveSections(sections, (e) =>
      toast.error(e instanceof Error ? e.message : tc("pageError.title")),
    ).then(({ saved, failed }) => {
      if (saved > 0) startTransition(() => router.refresh());
      setPhase(failed > 0 ? "idle" : "saved");
    });
  };

  React.useEffect(() => {
    if (phase !== "saved") return;
    const t = setTimeout(() => setPhase("idle"), 1500);
    return () => clearTimeout(t);
  }, [phase]);

  const state: State = {
    count,
    problems,
    phase,
    shake,
    blocked,
    saveAll,
    discardAll: () => {
      for (const id of dirtyIds) fns.current.get(id)?.discard();
    },
    showProblem: () => {
      const id = dirtyIds.find((i) => flags[i].problem);
      const anchor = id ? fns.current.get(id)?.anchor() : undefined;
      const el = anchor ? document.getElementById(anchor) : null;
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      const field = el?.matches("input, textarea")
        ? el
        : el?.querySelector<HTMLElement>("input, textarea");
      field?.focus({ preventScroll: true });
    },
  };

  return (
    <ApiContext.Provider value={api}>
      <StateContext.Provider value={state}>
        {children}
        <UnsavedChangesGuard
          when={count > 0 && phase !== "saving"}
          onBlocked={(on) => {
            setBlocked(on);
            if (on) setShake((n) => n + 1);
          }}
        />
      </StateContext.Provider>
    </ApiContext.Provider>
  );
}

/** True while the bar is writing, for fields that should hold still. */
export const useSaveBarSaving = () =>
  React.useContext(StateContext)?.phase === "saving";

export function useSaveBarSection({
  dirty,
  problem = null,
  anchor,
  save,
  discard,
}: SectionFlags & {
  anchor?: string;
  save: () => Promise<boolean>;
  discard: () => void;
}) {
  const api = React.useContext(ApiContext);
  const id = React.useId();
  const latest = React.useRef({ save, discard, anchor });
  React.useLayoutEffect(() => {
    latest.current = { save, discard, anchor };
  });
  React.useLayoutEffect(() => {
    api?.bind(id, {
      save: () => latest.current.save(),
      discard: () => latest.current.discard(),
      anchor: () => latest.current.anchor,
    });
    return () => api?.remove(id);
  }, [api, id]);
  React.useEffect(() => {
    api?.set(id, { dirty, problem: dirty ? problem : null });
  }, [api, id, dirty, problem]);
}

/** A section's draft of a server value. `save` answers null when the user backed out of a confirm. */
export function useSavedDraft<T>(
  server: T,
  opts: {
    save: (value: T) => Promise<ActionResult<unknown> | null>;
    problem?: (value: T) => string | string[] | null;
    anchor?: string;
  },
) {
  const [state, setState] = React.useState(() => freshDraft(server));
  const current = rebaseDraft(state, server);
  if (current !== state) setState(current);
  const dirty = !same(current.value, current.saved);
  const found = dirty ? (opts.problem?.(current.value) ?? null) : null;
  const problem = Array.isArray(found) && found.length === 0 ? null : found;

  const set = React.useCallback(
    (next: T | ((prev: T) => T)) =>
      setState((s) => ({
        ...s,
        value:
          typeof next === "function" ? (next as (p: T) => T)(s.value) : next,
      })),
    [],
  );

  useSaveBarSection({
    dirty,
    problem,
    anchor: opts.anchor,
    save: async () => {
      const value = current.value;
      const res = await opts.save(value);
      if (!res) return false;
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setState((s) => ({ ...s, saved: value }));
      return true;
    },
    discard: () => setState((s) => ({ ...s, value: s.saved })),
  });

  return {
    value: current.value,
    saved: current.saved,
    set,
    dirty,
    problem: Array.isArray(problem) ? problem[0] : problem,
  };
}

/** Holds a section's save on a confirm dialog: `ask()` resolves once the user answers. */
export function useConfirmGate() {
  const [open, setOpen] = React.useState(false);
  const resolver = React.useRef<((ok: boolean) => void) | null>(null);
  // Browser Back leaves with the question open: unanswered, the bar would say Saving on every page after.
  React.useEffect(
    () => () => {
      resolver.current?.(false);
      resolver.current = null;
    },
    [],
  );
  const answer = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
  };
  return {
    open,
    ask: () =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setOpen(true);
      }),
    confirm: () => answer(true),
    cancel: () => answer(false),
    // Spread into a controlled ConfirmAction.
    confirmProps: {
      open,
      onOpenChange: (o: boolean) => {
        if (!o) answer(false);
      },
      onConfirm: async (): Promise<ActionResult> => {
        answer(true);
        return { ok: true };
      },
    },
  };
}

export function ChangedDot({ show }: { show: boolean }) {
  const t = useTranslations("shared.saveBar");
  if (!show) return null;
  return (
    <span
      role="img"
      aria-label={t("unsaved")}
      className="inline-block size-2 shrink-0 rounded-full bg-warning"
    />
  );
}

const noSubscription = () => () => {};
const readIsMac = () => describeUserAgent(navigator.userAgent).os === "macOS";
const notMac = () => false;

// Where to save, when a navigation would drop the changes.
const SHAKE: MotionProps = {
  initial: { x: 0 },
  animate: { x: [0, -6, 6, -6, 6, 0] },
  transition: { duration: 0.4, ease: "easeInOut" },
};

/** The pill itself, mounted once by the shell under the page. */
export function SaveBar() {
  const t = useTranslations("shared.saveBar");
  const tc = useTranslations("common");
  const s = React.useContext(StateContext);
  const mac = React.useSyncExternalStore(noSubscription, readIsMac, notMac);
  const visible = !!s && (s.count > 0 || s.phase !== "idle");
  const saved = s?.phase === "saved" && s.count === 0;
  const saveAll = s?.saveAll;

  React.useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-save-bar", visible);
    return () => root.removeAttribute("data-save-bar");
  }, [visible]);

  React.useEffect(() => {
    if (!visible || !saveAll) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return;
      if ((e.target as HTMLElement | null)?.closest?.("[role='dialog']"))
        return;
      e.preventDefault();
      saveAll();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, saveAll]);

  const saving = s?.phase === "saving";
  return (
    <AnimatePresence>
      {s && visible && (
        <div
          key="save-bar"
          className={cn(
            "pointer-events-none sticky bottom-0 flex h-[calc(var(--floating-bar-bottom)+var(--save-bar-room))] items-end justify-center px-4 pb-(--floating-bar-bottom)",
            // Above the leave dialog's backdrop, so the shake shows where to save.
            s.blocked ? "z-[46]" : "z-40",
          )}
        >
          <FloatingPill
            key={s.shake}
            role="toolbar"
            aria-label={t("toolbar")}
            className={cn(saved && "pe-4")}
            {...(s.shake > 0 ? SHAKE : {})}
          >
            {saved ? (
              <span
                role="status"
                className="flex h-8 items-center gap-2 text-sm font-medium whitespace-nowrap max-md:h-11"
              >
                <Check className="size-4 text-success" />
                {t("saved")}
              </span>
            ) : (
              <>
                {s.problems > 0 ? (
                  <button
                    type="button"
                    onClick={s.showProblem}
                    className="flex cursor-pointer items-center gap-2 text-sm font-medium whitespace-nowrap text-destructive"
                  >
                    <span className="size-2 rounded-full bg-destructive" />
                    {t("problems", { count: s.problems })}
                  </button>
                ) : (
                  <span
                    aria-live="polite"
                    className="flex items-center gap-2 text-sm font-medium whitespace-nowrap"
                  >
                    <span className="size-2 rounded-full bg-warning" />
                    {t("changes", { count: s.count })}
                  </span>
                )}
                <span className="mx-1.5 h-5 w-px bg-border" />
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  disabled={saving}
                  onClick={s.discardAll}
                >
                  {t("discard")}
                </Button>
                <Button
                  size="sm"
                  className="rounded-full"
                  disabled={saving || s.problems > 0}
                  onClick={s.saveAll}
                  aria-keyshortcuts="Meta+S Control+S"
                >
                  {saving && <Spinner className="" />}
                  {saving ? t("saving") : tc("save")}
                  <kbd className="font-sans text-[11px] opacity-60 max-md:hidden">
                    {mac ? "⌘S" : "Ctrl S"}
                  </kbd>
                </Button>
              </>
            )}
          </FloatingPill>
        </div>
      )}
    </AnimatePresence>
  );
}
