"use client";

import * as React from "react";

/** Runs `job` once the page has settled. Safari has no requestIdleCallback. */
export function whenIdle(job: () => void, wait = 500): () => void {
  const timer = setTimeout(() => {
    if ("requestIdleCallback" in window) requestIdleCallback(job);
    else job();
  }, wait);
  return () => clearTimeout(timer);
}

/** Code fetched once: `now()` is it, when it is already here. A failed fetch is tried again. */
export function lazyFile<T>(fetch: () => Promise<T>) {
  let file: T | undefined;
  let started: Promise<T> | undefined;
  return {
    now: () => file,
    load: () =>
      (started ??= fetch().then(
        (f) => (file = f),
        (e) => {
          started = undefined;
          throw e;
        },
      )),
  };
}

/** A dialog outside the page's first files: fetched when the browser is idle, or as it first opens. */
export function onDemand<P extends { open?: boolean }>(
  fetch: () => Promise<React.ComponentType<P>>,
) {
  const file = lazyFile(fetch);
  return function OnDemand(props: P) {
    const { open = false } = props;
    const [asked, setAsked] = React.useState(open);
    const [dialog, setDialog] = React.useState(file.now);
    const [failure, setFailure] = React.useState<{ error: unknown }>();
    if (open && !asked) {
      setAsked(true);
      setDialog(file.now);
    }
    React.useEffect(() => whenIdle(() => void file.load().catch(() => {})), []);
    React.useEffect(() => {
      if (!asked || dialog) return;
      file.load().then(
        (d) => setDialog(() => d),
        (error) => setFailure({ error }),
      );
    }, [asked, dialog]);
    // The page's error screen knows how to reload a build that is gone.
    if (failure) throw failure.error;
    return asked && dialog ? <Opening dialog={dialog} props={props} /> : null;
  };
}

// Mounted closed and opened at once, so it sees the same change as a dialog that was always there.
function Opening<P extends { open?: boolean }>({
  dialog,
  props,
}: {
  dialog: React.ComponentType<P>;
  props: P;
}) {
  const [mounted, setMounted] = React.useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the second render is the point
  React.useLayoutEffect(() => setMounted(true), []);
  return React.createElement(dialog, { ...props, open: mounted && props.open });
}
