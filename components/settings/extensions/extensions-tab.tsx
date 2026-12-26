"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { ConfirmAction } from "@/components/shared/confirm-action";
import { useLastShown } from "@/components/shared/use-last-shown";
import { gql, gqlAction } from "@/lib/graphql-client";
import type {
  InstalledExtension,
  StagedPackage,
} from "@/lib/data/extension-packages";
import type { RemovedExtensionData } from "@/lib/data/extension-storage/removed";
import {
  UploadRefused,
  uploadExtensionPackage,
} from "@/lib/extensions/upload-client";
import { useFormats } from "@/lib/i18n/format";
import { useRouter } from "@/lib/nav";
import {
  ExtensionsView,
  type ListState,
  type UploadState,
} from "./extension-list";
import { InstallDialog } from "./install-dialog";
import { RemovedDataCard } from "./removed-data";
import { ExtensionSettingsDialog, saveSettings } from "./settings-dialog";
import { UpdateDialog } from "./update-dialog";
import { UninstallDataChoice } from "./uninstall-choice";

const FIELDS = `id slug name version description author { name url } verified status problem { needs version } installedAt origin signedBy worker { state lastError lastErrorAt pausedUntil } dataBytes settings { name type label required destination set value allowPrivate } webhooks { id label url sync public } approvedDestinations { origin private }`;

async function fetchList(): Promise<{
  list: ListState;
  removed: RemovedExtensionData[];
}> {
  try {
    const data = await gql<{
      extensions: InstalledExtension[];
      removedExtensionData: RemovedExtensionData[];
    }>(
      `query Extensions { extensions { ${FIELDS} } removedExtensionData { slug name bytes removedAt } }`,
    );
    return {
      list: { kind: "ready", extensions: data.extensions },
      removed: data.removedExtensionData,
    };
  } catch (e) {
    return {
      list: { kind: "error", message: (e as Error).message },
      removed: [],
    };
  }
}

export function ExtensionsTab({ maxBytes }: { maxBytes: number }) {
  const t = useTranslations("platform.extensions");
  const tr = useTranslations("platform.extensions.removedData");
  const tu = useTranslations("platform.extensions.update");
  const f = useFormats();
  const router = useRouter();
  const [list, setList] = React.useState<ListState>({ kind: "loading" });
  const [upload, setUpload] = React.useState<UploadState>({ kind: "idle" });
  const [staged, setStaged] = React.useState<StagedPackage | null>(null);
  const [removing, setRemoving] = React.useState<InstalledExtension | null>(
    null,
  );
  const removingShown = useLastShown(removing);
  const [settingUp, setSettingUp] = React.useState<InstalledExtension | null>(
    null,
  );
  const [deleteData, setDeleteData] = React.useState(false);
  const removingData = removingShown?.dataBytes ?? null;
  const [removed, setRemoved] = React.useState<RemovedExtensionData[]>([]);
  const [deleting, setDeleting] = React.useState<RemovedExtensionData | null>(
    null,
  );
  const deletingShown = useLastShown(deleting);
  const [dragging, setDragging] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const lastFile = React.useRef<File | null>(null);

  const apply = (r: Awaited<ReturnType<typeof fetchList>>) => {
    setList(r.list);
    setRemoved(r.removed);
  };
  const load = () => fetchList().then(apply);
  React.useEffect(() => {
    void fetchList().then(apply);
  }, []);
  // The sidebar lists the extensions' pages.
  const reload = () => {
    router.refresh();
    return load();
  };

  function send(file: File) {
    if (upload.kind === "uploading") return;
    if (file.size > maxBytes) {
      const message = t("tooLarge", {
        size: f.bytes(file.size),
        max: f.bytes(maxBytes),
      });
      setUpload({
        kind: "failed",
        file: file.name,
        failure: { check: "size", conflict: false, message },
      });
      return;
    }
    lastFile.current = file;
    setUpload({ kind: "uploading", file: file.name, progress: 0 });
    uploadExtensionPackage(file, (progress) =>
      setUpload({ kind: "uploading", file: file.name, progress }),
    )
      .then((p) => {
        setUpload({ kind: "idle" });
        setStaged(p);
      })
      .catch((e: unknown) =>
        setUpload({
          kind: "failed",
          file: file.name,
          failure:
            e instanceof UploadRefused
              ? e.failure
              : { check: null, conflict: false, message: String(e) },
        }),
      );
  }

  // Only a dragged file lights the page up, never dragged text.
  const carriesFiles = (e: React.DragEvent) =>
    e.dataTransfer.types.includes("Files");
  // An open dialog is a portal: its events come here too, and a drop there would swap the package it asks about.
  const onPage = (e: React.DragEvent) =>
    e.currentTarget.contains(e.target as Node);

  return (
    <div
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(onPage(e));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(false);
        if (!onPage(e)) return;
        const file = e.dataTransfer.files[0];
        if (file) send(file);
      }}
    >
      <ExtensionsView
        list={list}
        upload={upload}
        dragging={dragging}
        onUpload={() => input.current?.click()}
        onRetry={() => {
          setList({ kind: "loading" });
          void load();
        }}
        onUninstall={(x) => {
          setDeleteData(false);
          setRemoving(x);
        }}
        onSettings={setSettingUp}
        onResume={async (x) => {
          const res = await gqlAction(
            `mutation ResumeExtension($id: ID!) { resumeExtension(id: $id) { id } }`,
            { id: x.id },
          );
          if (res.ok) await load();
          return res;
        }}
        onDismiss={() => setUpload({ kind: "idle" })}
      />
      <RemovedDataCard items={removed} onDelete={setDeleting} />
      <input
        ref={input}
        type="file"
        accept=".depx"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) send(file);
          e.target.value = "";
        }}
      />

      <InstallDialog
        staged={staged}
        onClose={() => setStaged(null)}
        onInstall={async (p, settings) => {
          const res = await gqlAction(
            `mutation InstallExtension($stagedId: String!, $settings: [ExtensionSettingInput!]) { installExtension(stagedId: $stagedId, settings: $settings) { id } }`,
            { stagedId: p.stagedId, settings },
          );
          if (res.ok) await reload();
          return res;
        }}
      />

      <ExtensionSettingsDialog
        extension={settingUp}
        onClose={() => setSettingUp(null)}
        onSave={async (x, settings) => {
          const res = await saveSettings(x, settings);
          if (res.ok) await load();
          return res;
        }}
      />

      <UpdateDialog
        staged={staged}
        onClose={() => setStaged(null)}
        onUpdate={async (p) => {
          const res = await gqlAction(
            `mutation UpdateExtension($stagedId: String!, $fromVersion: String!) { updateExtension(stagedId: $stagedId, fromVersion: $fromVersion) { id } }`,
            { stagedId: p.stagedId, fromVersion: p.update!.fromVersion },
          );
          if (res.ok) router.refresh();
          const now = await fetchList();
          apply(now);
          const live =
            now.list.kind === "ready"
              ? now.list.extensions.find((x) => x.slug === p.slug)
              : undefined;
          const file = lastFile.current;
          if (
            res.ok ||
            !file ||
            !live ||
            live.version === p.update!.fromVersion
          )
            return res;
          // Another admin updated it meanwhile: the same file is checked again, for a diff from the new version.
          setStaged(null);
          send(file);
          return {
            ok: false,
            error: tu("reloaded", { name: p.name, version: live.version }),
          };
        }}
      />

      <ConfirmAction
        open={removing !== null}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={t("uninstallTitle", { name: removingShown?.name ?? "" })}
        description={t(
          removingData === null ? "uninstallBody" : "uninstallBodyData",
          { name: removingShown?.name ?? "" },
        )}
        extra={
          removingData !== null && (
            <UninstallDataChoice
              name={removingShown?.name ?? ""}
              bytes={removingData}
              deleteData={deleteData}
              onChange={setDeleteData}
            />
          )
        }
        confirmLabel={t("uninstall")}
        successMessage={t(
          deleteData ? "uninstalledDataDeleted" : "uninstalled",
          {
            name: removingShown?.name ?? "",
          },
        )}
        optimistic
        onConfirm={async () => {
          const gone = removing!;
          setList((l) =>
            l.kind === "ready"
              ? {
                  kind: "ready",
                  extensions: l.extensions.filter((x) => x.id !== gone.id),
                }
              : l,
          );
          const res = await gqlAction(
            `mutation UninstallExtension($id: ID!, $deleteData: Boolean) { uninstallExtension(id: $id, deleteData: $deleteData) }`,
            { id: gone.id, deleteData },
          );
          await reload();
          return res;
        }}
      />

      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={tr("deleteTitle", { name: deletingShown?.name ?? "" })}
        description={tr("deleteBody", { name: deletingShown?.name ?? "" })}
        confirmLabel={tr("deleteConfirm")}
        successMessage={tr("deleted", { name: deletingShown?.name ?? "" })}
        optimistic
        onConfirm={async () => {
          const gone = deleting!;
          setRemoved((r) => r.filter((d) => d.slug !== gone.slug));
          const res = await gqlAction(
            `mutation DeleteRemovedExtensionData($slug: ID!) { deleteRemovedExtensionData(slug: $slug) }`,
            { slug: gone.slug },
          );
          await load();
          return res;
        }}
      />
    </div>
  );
}
