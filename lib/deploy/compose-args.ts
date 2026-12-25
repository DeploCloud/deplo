export const COMPOSE_UP_ARGS_MAX_TOKENS = 24;
export const COMPOSE_UP_ARGS_MAX_TOKEN_LENGTH = 128;

const DENIED = new Set([
  "-p",
  "--project-name",
  "-f",
  "--file",
  "--env-file",
  "--project-directory",
]);

// An allowlist of `compose up`'s own flags: a glued `-pNAME` or `-f/path` is no denied token.
const ALLOWED = new Set([
  "--abort-on-container-exit",
  "--abort-on-container-failure",
  "--always-recreate-deps",
  "--attach",
  "--attach-dependencies",
  "--build",
  "-d",
  "--detach",
  "--dry-run",
  "--exit-code-from",
  "--force-recreate",
  "--menu",
  "--no-attach",
  "--no-build",
  "--no-color",
  "--no-deps",
  "--no-log-prefix",
  "--no-recreate",
  "--no-start",
  "--profile",
  "--pull",
  "--quiet-build",
  "--quiet-pull",
  "--remove-orphans",
  "-V",
  "--renew-anon-volumes",
  "--scale",
  "-t",
  "--timeout",
  "--timestamps",
  "--wait",
  "--wait-timeout",
  "-w",
  "--watch",
  "-y",
  "--yes",
]);

const TOKEN_RE = /^[A-Za-z0-9._:/=,+@-]+$/;

export function parseComposeUpArgs(raw: string | null | undefined): string[] {
  return (raw ?? "").trim().split(/\s+/).filter(Boolean);
}

const SKIPS_RECREATE = new Set(["--no-recreate", "--dry-run"]);

/** The saved flags without those that let an apply succeed while the old container stays as it was. */
export function recreatingComposeUpArgs(
  raw: string | null | undefined,
): string[] {
  return parseComposeUpArgs(raw).filter(
    (token) => !SKIPS_RECREATE.has(token.split("=")[0]!),
  );
}

export type ComposeUpArgsIssue =
  | { id: "tooMany"; count: number; max: number }
  | { id: "flagFirst"; token: string }
  | { id: "tooLong"; start: string; max: number }
  | { id: "notPlain"; token: string }
  | { id: "reserved"; name: string }
  | { id: "unknownFlag"; name: string };

// The server refuses with the keyed error (errors.apps.composeArgs); the panel shows validateComposeUpArgs.
export function composeUpArgsIssue(raw: string): ComposeUpArgsIssue | null {
  const tokens = parseComposeUpArgs(raw);
  if (tokens.length === 0) return null;
  if (tokens.length > COMPOSE_UP_ARGS_MAX_TOKENS)
    return {
      id: "tooMany",
      count: tokens.length,
      max: COMPOSE_UP_ARGS_MAX_TOKENS,
    };
  if (!tokens[0].startsWith("-")) return { id: "flagFirst", token: tokens[0] };
  for (const token of tokens) {
    if (token.length > COMPOSE_UP_ARGS_MAX_TOKEN_LENGTH)
      return {
        id: "tooLong",
        start: token.slice(0, 20),
        max: COMPOSE_UP_ARGS_MAX_TOKEN_LENGTH,
      };
    if (!TOKEN_RE.test(token)) return { id: "notPlain", token };
    const name = token.includes("=")
      ? token.slice(0, token.indexOf("="))
      : token;
    if (DENIED.has(name)) return { id: "reserved", name };
    if (token.startsWith("-") && !ALLOWED.has(name))
      return { id: "unknownFlag", name };
  }
  return null;
}

export function validateComposeUpArgs(raw: string): string | null {
  const p = composeUpArgsIssue(raw);
  switch (p?.id) {
    case "tooMany":
      return `That is ${p.count} arguments - ${p.max} is the most a bring-up can take.`;
    case "flagFirst":
      return `Extra flags only: "${p.token}" isn't one. Deplo already supplies "docker compose … up -d", so start with a flag like --pull.`;
    case "tooLong":
      return `"${p.start}…" is longer than ${p.max} characters.`;
    case "notPlain":
      return `"${p.token}" isn't a plain flag or value. Write each one separately, with no quotes, and no shell syntax - the command is run directly, not through a shell.`;
    case "reserved":
      return `"${p.name}" is Deplo's to set - it decides which stack comes up.`;
    case "unknownFlag":
      return `"${p.name}" isn't a flag of compose up. Write each flag in full, like --wait or --timeout=60.`;
    default:
      return null;
  }
}

export function composeUpCommandPreview(opts: {
  slug: string;
  usesEnvFile: boolean;
  extra: string[];
}): string {
  const stack = `/data/stacks/${opts.slug}.yml`;
  const parts = ["docker", "compose", "-p", `deplo-${opts.slug}`, "-f", stack];
  if (opts.usesEnvFile)
    parts.push("--env-file", `/data/stacks/${opts.slug}.env`);
  parts.push("up", "-d", "--remove-orphans", ...opts.extra);
  return parts.join(" ");
}
