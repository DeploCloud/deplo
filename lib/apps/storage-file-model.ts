import { clientText } from "../i18n/client-text";

export interface StorageFileDraft {
  path: string;
  status: "loading" | "editable" | "blocked" | "error";
  saved: string;
  draft: string;
  exists: boolean;
  message: string;
}

const BLOCKED_KEY = {
  folder: "fileIsFolder",
  binary: "fileIsBinary",
  "too-large": "fileTooLarge",
} as const;

export function storageFileDraft(
  file: { path: string; state: string; text: string },
  keepDraft?: string,
): StorageFileDraft {
  if (file.state === "text" || file.state === "new") {
    return {
      path: file.path,
      status: "editable",
      exists: file.state === "text",
      saved: file.text,
      draft: keepDraft ?? file.text,
      message: "",
    };
  }
  return {
    path: file.path,
    status: "blocked",
    exists: true,
    saved: "",
    draft: "",
    message: clientText(
      BLOCKED_KEY[file.state as keyof typeof BLOCKED_KEY] ?? "fileUnwritable",
    ),
  };
}

export function loadingFileDraft(path: string): StorageFileDraft {
  return {
    path,
    status: "loading",
    saved: "",
    draft: "",
    exists: false,
    message: "",
  };
}

export function unpathedFileDraft(text: string): StorageFileDraft {
  return {
    path: "",
    status: "editable",
    saved: "",
    draft: text,
    exists: false,
    message: "",
  };
}

export function failedFileDraft(
  path: string,
  message: string,
): StorageFileDraft {
  return {
    path,
    status: "error",
    saved: "",
    draft: "",
    exists: false,
    message,
  };
}

export function fileDraftIsDirty(
  draft: StorageFileDraft | undefined,
  path: string,
): boolean {
  return (
    draft?.status === "editable" &&
    draft.path === path &&
    draft.draft !== draft.saved
  );
}

export function pendingFileWrite(
  draft: StorageFileDraft | undefined,
  path: string,
): string | null {
  if (!path) return null;
  if (!draft || draft.path !== path) return null;
  if (draft.status !== "editable") return null;
  if (draft.exists && draft.draft === draft.saved) return null;
  return draft.draft;
}
