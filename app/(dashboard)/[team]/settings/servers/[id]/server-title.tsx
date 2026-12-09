"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import {
  RenameInput,
  useInlineRename,
  type InlineRename,
} from "@/components/shared/inline-rename";

export const RENAME_SERVER = `mutation($id: ID!, $name: String!) { renameServer(id: $id, name: $name) { id } }`;

const ServerRenameContext = React.createContext<InlineRename | null>(null);

// The header's title and its menu are separate slots, so they share the rename here.
export function ServerRenameProvider({
  serverId,
  name,
  children,
}: {
  serverId: string;
  name: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("servers.rename");
  const rename = useInlineRename(serverId, name, RENAME_SERVER, t("done"));
  return <ServerRenameContext value={rename}>{children}</ServerRenameContext>;
}

export function useServerRename(): InlineRename {
  const rename = React.use(ServerRenameContext);
  if (!rename) throw new Error("useServerRename needs a ServerRenameProvider");
  return rename;
}

export function ServerTitle() {
  const t = useTranslations("servers.rename");
  const rename = useServerRename();
  return rename.editing ? (
    <RenameInput rename={rename} label={t("label")} />
  ) : (
    rename.name
  );
}
