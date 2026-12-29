"use client";

import { useFlatPathname } from "@/lib/nav";
import { RolesIndexEmpty } from "@/components/settings/roles/roles-frame";
import { RoleEditor } from "./role-editor";

/** The pane under the roles rail while it loads, shaped like the page its address names. */
export function RolePaneSkeleton() {
  const pathname = useFlatPathname();
  const sub = pathname.slice("/settings/roles".length).replace(/^\//, "");
  if (!sub)
    return (
      <div aria-busy>
        <RolesIndexEmpty canManage />
      </div>
    );
  return (
    <RoleEditor
      mode={sub === "new" ? "create" : "edit"}
      canManage
      tree={[]}
      loading
    />
  );
}
