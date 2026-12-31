"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { VolumeFields } from "@/components/apps/volume-fields/volume-editor";
import { StorageFileEditor } from "@/components/apps/storage-file-editor";
import {
  failedFileDraft,
  fileDraftIsDirty,
  loadingFileDraft,
  pendingFileWrite,
  storageFileDraft,
  unpathedFileDraft,
  type StorageFileDraft,
} from "@/lib/apps/storage-file-model";
import {
  effectiveMountPath,
  kindOf,
  normalizeFilesPath,
  volumeProblem,
  volumeSetProblem,
} from "@/lib/apps/volume-model";
import {
  ChangedDot,
  useSaveBarSection,
} from "@/components/shared/save-bar/save-bar";
import type { VolumeMount } from "@/lib/types/container";
import { mergeVolumes } from "./merge-volumes";
import type { ComposeMount } from "@/lib/apps/compose-storage";
import { gql, gqlAction } from "@/lib/graphql-client";

function volumesKey(vs: VolumeMount[], workdir?: string | null): string {
  return JSON.stringify(
    vs.map((v) => {
      const kind = kindOf(v);
      return {
        type: kind,
        name: kind === "named" ? v.name.trim().toLowerCase() : "",
        projectPath: kind === "app" ? normalizeFilesPath(v.projectPath) : "",
        hostPath: kind === "host" ? (v.hostPath ?? "").trim() : "",
        service: (v.service ?? "").trim(),
        mountPath: effectiveMountPath(v, workdir),
        readOnly: v.readOnly,
        propagation: kind === "host" ? (v.propagation ?? "") : "",
      };
    }),
  );
}

const READ_FILE = /* GraphQL */ `
  query AppStorageFile($appId: ID!, $path: String!) {
    appStorageFile(appId: $appId, path: $path) {
      path
      state
      text
    }
  }
`;

const WRITE_FILE = /* GraphQL */ `
  mutation WriteAppFile($appId: ID!, $path: String!, $content: String!) {
    writeAppFile(id: $appId, path: $path, content: $content)
  }
`;

const SET_VOLUMES = /* GraphQL */ `
  mutation SetAppVolumes($id: ID!, $volumes: [VolumeInput!]!) {
    setAppVolumes(id: $id, volumes: $volumes) {
      id
    }
  }
`;

const READ_DEBOUNCE_MS = 300;

interface StorageFileResult {
  path: string;
  state: string;
  text: string;
}

type StorageSettingsProps = React.ComponentProps<typeof StorageSettingsCard>;

export function StorageSettingsForm(
  props: Omit<StorageSettingsProps, "onDiscard">,
) {
  const [generation, setGeneration] = React.useState(0);
  return (
    <StorageSettingsCard
      key={generation}
      {...props}
      onDiscard={() => setGeneration((g) => g + 1)}
    />
  );
}

function StorageSettingsCard({
  appId,
  slug,
  volumes: initialVolumes,
  composeMounts,
  storeManaged = false,
  composeServices,
  defaultComposeService,
  canMountHostVolumes,
  canManageFiles,
  containerWorkdir,
  onDiscard,
}: {
  onDiscard: () => void;
  appId: string;
  slug: string;
  volumes: VolumeMount[];
  composeMounts: ComposeMount[];
  storeManaged?: boolean;
  composeServices: string[];
  defaultComposeService?: string | null;
  canMountHostVolumes: boolean;
  canManageFiles: boolean;
  containerWorkdir?: string | null;
}) {
  const t = useTranslations("appSettings.storage");
  const tv = useTranslations("app.volumes");
  const [volumes, setVolumes] = React.useState<VolumeMount[]>(initialVolumes);
  const [files, setFiles] = React.useState<Record<string, StorageFileDraft>>(
    {},
  );

  const currentVolumesKey = React.useMemo(
    () => volumesKey(volumes, containerWorkdir),
    [volumes, containerWorkdir],
  );
  const [savedVolumesKey, setSavedVolumesKey] =
    React.useState(currentVolumesKey);

  // The save sends the whole list, so what a teammate added since has to be in it.
  const [server, setServer] = React.useState(initialVolumes);
  const serverKey = volumesKey(initialVolumes, containerWorkdir);
  if (serverKey !== volumesKey(server, containerWorkdir)) {
    setServer(initialVolumes);
    setSavedVolumesKey(serverKey);
    setVolumes(
      currentVolumesKey === savedVolumesKey
        ? initialVolumes
        : mergeVolumes(volumes, server, initialVolumes),
    );
  }

  const fileTargets = React.useMemo(
    () =>
      volumes
        .filter((v) => kindOf(v) === "app")
        .map((v) => ({ id: v.id, path: normalizeFilesPath(v.projectPath) })),
    [volumes],
  );
  const targetsKey = JSON.stringify(fileTargets);

  const targetsRef = React.useRef(fileTargets);
  const filesRef = React.useRef(files);
  React.useEffect(() => {
    targetsRef.current = fileTargets;
    filesRef.current = files;
  });

  const inFlight = React.useRef(
    new Map<
      string,
      { path: string; token: object; promise: Promise<StorageFileDraft> }
    >(),
  );

  const loadFile = React.useCallback(
    (rowId: string, path: string): Promise<StorageFileDraft> => {
      const running = inFlight.current.get(rowId);
      if (running && running.path === path) return running.promise;
      const token = {};
      const superseded = () => inFlight.current.get(rowId)?.token !== token;
      const promise = gql<{ appStorageFile: StorageFileResult }>(READ_FILE, {
        appId,
        path,
      })
        .then(({ appStorageFile }) => {
          const previous = filesRef.current[rowId];
          const keep =
            previous?.status === "editable" && previous.draft !== previous.saved
              ? previous.draft
              : undefined;
          const next = storageFileDraft({ ...appStorageFile, path }, keep);
          if (!superseded()) setFiles((prev) => ({ ...prev, [rowId]: next }));
          return next;
        })
        .catch((e) => {
          const next = failedFileDraft(
            path,
            e instanceof Error ? e.message : t("unknownError"),
          );
          if (!superseded()) setFiles((prev) => ({ ...prev, [rowId]: next }));
          return next;
        })
        .finally(() => {
          if (!superseded()) inFlight.current.delete(rowId);
        });
      inFlight.current.set(rowId, { path, token, promise });
      return promise;
    },
    [appId, t],
  );

  React.useEffect(() => {
    if (!canManageFiles) return;
    const timer = setTimeout(() => {
      for (const t of targetsRef.current) {
        if (!t.path) continue;
        const current = filesRef.current[t.id];
        if (current && current.path === t.path) continue;
        void loadFile(t.id, t.path);
      }
    }, READ_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [targetsKey, canManageFiles, loadFile]);

  function setDraft(rowId: string, text: string) {
    setFiles((prev) => {
      const current = prev[rowId];
      if (!current) return { ...prev, [rowId]: unpathedFileDraft(text) };
      if (current.status !== "editable") return prev;
      return { ...prev, [rowId]: { ...current, draft: text } };
    });
  }

  const contentDirty = fileTargets.some((t) =>
    fileDraftIsDirty(files[t.id], t.path),
  );
  const dirty = currentVolumesKey !== savedVolumesKey || contentDirty;

  const problem =
    volumes
      .map((v) => volumeProblem(v, tv, containerWorkdir)?.message)
      .find(Boolean) ??
    volumeSetProblem(volumes, tv, containerWorkdir) ??
    null;

  useSaveBarSection({
    dirty,
    problem,
    anchor: "mounted-storage",
    save: saveVolumes,
    discard: onDiscard,
  });

  async function saveVolumes(): Promise<boolean> {
    const committedVolumesKey = volumesKey(volumes, containerWorkdir);
    const targets = fileTargets;
    // Files first, so no row is ever saved pointing at a file that isn't there.
    const written: { id: string; path: string; text: string }[] = [];
    if (canManageFiles) {
      for (const t of targets) {
        if (!t.path) continue;
        const known = filesRef.current[t.id];
        const file =
          known && known.path === t.path && known.status !== "loading"
            ? known
            : await loadFile(t.id, t.path);
        const content = pendingFileWrite(file, t.path);
        if (content === null) continue;
        const res = await gqlAction(WRITE_FILE, {
          appId,
          path: t.path,
          content,
        });
        if (!res.ok) {
          toast.error(`${t.path}: ${res.error}`);
          return false;
        }
        written.push({ id: t.id, path: t.path, text: content });
      }
    }

    const res = await gqlAction(SET_VOLUMES, {
      id: appId,
      volumes: volumes.map((v) => ({
        id: v.id,
        type: kindOf(v),
        name: kindOf(v) === "named" ? v.name.trim() : "",
        projectPath:
          kindOf(v) === "app" ? normalizeFilesPath(v.projectPath) : undefined,
        hostPath: kindOf(v) === "host" ? (v.hostPath ?? "").trim() : undefined,
        service: (v.service ?? "").trim() || undefined,
        mountPath: effectiveMountPath(v, containerWorkdir),
        readOnly: v.readOnly,
        propagation:
          kindOf(v) === "host" ? (v.propagation ?? undefined) : undefined,
      })),
    });
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    setSavedVolumesKey(committedVolumesKey);
    if (written.length > 0) {
      setFiles((prev) => {
        const next = { ...prev };
        for (const w of written) {
          const current = next[w.id];
          if (current?.path !== w.path) continue;
          next[w.id] = { ...current, saved: w.text, exists: true };
        }
        return next;
      });
    }
    return true;
  }

  return (
    <Card id="mounted-storage">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("info")} docs="storage.overview" />
          <ChangedDot show={dirty} />
        </CardTitle>
      </CardHeader>
      <CardContent>
        <VolumeFields
          slug={slug}
          volumes={volumes}
          composeMounts={composeMounts}
          storeManaged={storeManaged}
          composeServices={composeServices}
          defaultComposeService={defaultComposeService}
          canMountHostVolumes={canMountHostVolumes}
          containerWorkdir={containerWorkdir}
          revealProblems={dirty && problem != null}
          fileContent={(mount) => {
            const path = normalizeFilesPath(mount.projectPath);
            return (
              <StorageFileEditor
                path={path}
                state={files[mount.id]}
                canManageFiles={canManageFiles}
                onChange={(text) => setDraft(mount.id, text)}
                onRetry={() => {
                  inFlight.current.delete(mount.id);
                  setFiles((prev) => ({
                    ...prev,
                    [mount.id]: loadingFileDraft(path),
                  }));
                  void loadFile(mount.id, path);
                }}
              />
            );
          }}
          onChange={setVolumes}
        />
      </CardContent>
      <CardFooter className="border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">
          {t("appliedNextProduction")}
        </p>
      </CardFooter>
    </Card>
  );
}
