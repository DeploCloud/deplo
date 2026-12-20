import type { CheckName } from "@deplocloud/sdk/package";

import { clientText } from "@/lib/i18n/client-text";
import type { StagedPackage } from "@/lib/data/extension-packages";
import {
  isServerDisconnected,
  reportServerUnreachable,
} from "@/lib/server-connection";

/** Why an upload was refused: `check` names the install check that failed, when one did. */
export interface UploadFailure {
  check: CheckName | "static" | null;
  conflict: boolean;
  message: string;
}

export class UploadRefused extends Error {
  constructor(readonly failure: UploadFailure) {
    super(failure.message);
  }
}

const CHECKS: readonly string[] = [
  "size",
  "paths",
  "checksums",
  "signature",
  "manifest",
  "static",
];

/** Reads the route's error body: `{ check, message }` from a failed check, `{ error }` otherwise. */
export function failureOf(status: number, body: unknown): UploadFailure {
  const b = (body ?? {}) as {
    check?: unknown;
    message?: unknown;
    error?: unknown;
  };
  if (typeof b.check === "string" && CHECKS.includes(b.check))
    return {
      check: b.check as UploadFailure["check"],
      conflict: status === 409,
      message: typeof b.message === "string" ? b.message : "",
    };
  return {
    check: null,
    conflict: false,
    message: typeof b.error === "string" ? b.error : clientText("uploadFailed"),
  };
}

const unreachable = () => {
  reportServerUnreachable();
  return new UploadRefused(
    failureOf(0, { error: clientText("serverUnreachable") }),
  );
};

/** Uploads a .depx to be checked and staged; rejects with UploadRefused. */
export function uploadExtensionPackage(
  file: File,
  onProgress: (percent: number) => void,
): Promise<StagedPackage> {
  return new Promise((resolve, reject) => {
    if (isServerDisconnected()) return reject(unreachable());
    const form = new FormData();
    form.append("package", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/extensions/packages");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    // A small file may report no progress at all; once sent, the server is checking it.
    xhr.upload.onload = () => onProgress(100);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && body) return resolve(body as StagedPackage);
      if (!body && (xhr.status === 0 || xhr.status >= 500))
        return reject(unreachable());
      reject(new UploadRefused(failureOf(xhr.status, body)));
    };
    xhr.onerror = () => reject(unreachable());
    xhr.send(form);
  });
}
