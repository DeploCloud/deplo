import prettyBytes from "pretty-bytes";

import { clientText, pageLocale } from "@/lib/i18n/client-text";
import {
  MAX_UPLOAD_BYTES,
  ACCEPT_RE,
  uploadNameHeader,
} from "@/lib/deploy/upload-shared";
import {
  isServerDisconnected,
  reportServerUnreachable,
  ServerUnreachableError,
} from "@/lib/server-connection";

export function validateArchive(file: File): string | null {
  if (!ACCEPT_RE.test(file.name)) {
    return clientText("archiveUnsupported");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    const max = prettyBytes(MAX_UPLOAD_BYTES, {
      binary: true,
      locale: pageLocale(),
    });
    return clientText("archiveTooLarge", { max });
  }
  return null;
}

export function uploadArchive(
  appId: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isServerDisconnected()) {
      reject(new ServerUnreachableError());
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/apps/${appId}/upload`);
    xhr.setRequestHeader("X-Upload-Filename", uploadNameHeader(file.name));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable)
          onProgress(Math.round((e.loaded / e.total) * 100));
      };
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        try {
          const msg = JSON.parse(xhr.responseText)?.error;
          if (msg) {
            reject(new Error(msg));
            return;
          }
        } catch {}
        if (xhr.status >= 500 || xhr.status === 0) {
          reportServerUnreachable();
          reject(new ServerUnreachableError());
          return;
        }
        reject(new Error(clientText("uploadFailed")));
      }
    };
    xhr.onerror = () => {
      reportServerUnreachable();
      reject(new ServerUnreachableError());
    };
    xhr.send(file);
  });
}
