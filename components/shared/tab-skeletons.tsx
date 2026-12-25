"use client";

import * as React from "react";

type File = () => Promise<React.ComponentType>;

/** One file per tab, so no page carries every tab's code. Once a file is here its skeleton draws at once. */
export function tabSkeletons<N extends string>(files: Record<N, File>) {
  const started = new Map<N, Promise<React.ComponentType>>();
  const load = (name: N) => {
    let file = started.get(name);
    if (!file) {
      file = files[name]();
      file.catch(() => started.delete(name));
      started.set(name, file);
    }
    return file;
  };
  function Loaded({ name }: { name: N }) {
    return React.createElement(React.use(load(name)));
  }
  return {
    has: (name: string): name is N => Object.hasOwn(files, name),
    Tab: ({ name }: { name: N }) => (
      <React.Suspense fallback={<div aria-busy />}>
        <Loaded name={name} />
      </React.Suspense>
    ),
    loadAll: async () => {
      for (const name of Object.keys(files) as N[])
        await load(name).catch(() => {});
    },
  };
}
