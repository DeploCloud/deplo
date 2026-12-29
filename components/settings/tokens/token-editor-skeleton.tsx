"use client";

import { TokenEditor } from "./token-editor";

/** The editor while its token and scope tree load; `mode` comes from the address. */
export function TokenEditorSkeleton({ mode }: { mode: "create" | "edit" }) {
  return (
    <TokenEditor
      mode={mode}
      tree={[]}
      activeTeamId=""
      canGrantInstanceAdmin
      publicUrl=""
      loading
    />
  );
}
