export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;

export const KNOWN_EXTS = [".tar.gz", ".tgz", ".tar", ".zip"] as const;

export const ACCEPT_ATTR = KNOWN_EXTS.join(",");

export const ACCEPT_RE = /\.(tar\.gz|tgz|tar|zip)$/i;

export function archiveExt(filename: string): string | null {
  const lower = filename.toLowerCase();
  return KNOWN_EXTS.find((ext) => lower.endsWith(ext)) ?? null;
}

// A header carries Latin-1 alone, and a Mac spells "caffè.zip" outside it.
export const uploadNameHeader = (filename: string): string =>
  encodeURIComponent(filename);

export function uploadNameFromHeader(header: string | null): string {
  const raw = header?.trim() || "archive.tar.gz";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
