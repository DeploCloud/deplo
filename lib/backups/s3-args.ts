import { brandName } from "../branding/current";

export const S3_ARGS_MAX_TOKENS = 8;
const S3_ARGS_MAX_TOKEN_LENGTH = 128;

export const S3_ARGS_ALLOWED: Record<string, string> = {
  "--s3-sign-accept-encoding":
    "Whether Accept-Encoding takes part in the request signature. Set it false for a gateway that rejects the signature Deplo sends.",
  "--s3-force-path-style":
    "Address the bucket in the URL path instead of the hostname. Deplo already picks this from the provider; set it to override.",
  "--s3-insecure-skip-verify":
    "Accept any TLS certificate from the endpoint - for a self-hosted store on a self-signed certificate.",
  "--s3-disable-content-sha256":
    "Upload without the streaming content hash, for a gateway that rejects it.",
};

const TOKEN_RE = /^[A-Za-z0-9._:/=,+@-]+$/;

export function parseS3Args(raw: string | null | undefined): string[] {
  return (raw ?? "").trim().split(/\s+/).filter(Boolean);
}

function allowedList(): string {
  return Object.keys(S3_ARGS_ALLOWED).join(", ");
}

type S3ArgsIssue =
  | { id: "tooMany"; count: number; max: number }
  | { id: "tooLong"; start: string; max: number }
  | { id: "notPlain"; token: string }
  | { id: "noValue"; token: string }
  | { id: "unknown"; name: string; allowed: string }
  | { id: "notBoolean"; name: string; value: string };

// The server refuses with the keyed error (errors.backups.destination.s3Args); the panel shows validateS3Args.
export function s3ArgsIssue(raw: string): S3ArgsIssue | null {
  const tokens = parseS3Args(raw);
  if (tokens.length === 0) return null;
  if (tokens.length > S3_ARGS_MAX_TOKENS)
    return { id: "tooMany", count: tokens.length, max: S3_ARGS_MAX_TOKENS };
  for (const token of tokens) {
    if (token.length > S3_ARGS_MAX_TOKEN_LENGTH)
      return {
        id: "tooLong",
        start: token.slice(0, 20),
        max: S3_ARGS_MAX_TOKEN_LENGTH,
      };
    if (!TOKEN_RE.test(token)) return { id: "notPlain", token };
    const eq = token.indexOf("=");
    if (eq < 0) return { id: "noValue", token };
    const name = token.slice(0, eq);
    const value = token.slice(eq + 1);
    // An allowlist: a real flag the agent has no mapping for must be refused, never accepted and silently dropped.
    if (!Object.hasOwn(S3_ARGS_ALLOWED, name))
      return { id: "unknown", name, allowed: allowedList() };
    if (value !== "true" && value !== "false")
      return { id: "notBoolean", name, value };
  }
  return null;
}

// `brand` is for the browser: only the server's brandName() knows the instance's name.
export function validateS3Args(
  raw: string,
  brand = brandName(),
): string | null {
  const p = s3ArgsIssue(raw);
  switch (p?.id) {
    case "tooMany":
      return `That is ${p.count} flags - ${p.max} is the most a destination can take.`;
    case "tooLong":
      return `The argument that starts with "${p.start}" is longer than ${p.max} characters.`;
    case "notPlain":
      return `"${p.token}" isn't a plain flag. Write each one separately as --flag=value, with no quotes and no shell syntax.`;
    case "noValue":
      return `"${p.token}" needs a value, like ${p.token}=true.`;
    case "unknown":
      return `${brand} doesn't know "${p.name}". The flags it applies are: ${p.allowed}.`;
    case "notBoolean":
      return `"${p.name}" takes true or false, not "${p.value}".`;
    default:
      return null;
  }
}
