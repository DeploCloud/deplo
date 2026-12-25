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

// Those of ALLOWED that take the next token as their value when they carry no `=`, whatever it looks like.
const TAKES_VALUE = new Set([
  "--attach",
  "--exit-code-from",
  "--no-attach",
  "--profile",
  "--pull",
  "--scale",
  "-t",
  "--timeout",
  "--wait-timeout",
]);

const TOKEN_RE = /^[A-Za-z0-9._:/=,+@-]+$/;

export function parseComposeUpArgs(raw: string | null | undefined): string[] {
  return (raw ?? "").trim().split(/\s+/).filter(Boolean);
}

// A service name brings up only that service; `--remove-orphans=false` undoes Deplo's own and keeps a removed service up.
const keepsOldContainer = (token: string) =>
  !token.startsWith("-") ||
  /^--(no-recreate|dry-run)(=|$)/.test(token) ||
  token.startsWith("--remove-orphans=");

/** The saved flags for an apply that must leave no container as it was, and what it leaves out. */
export function forcedComposeUpArgs(raw: string | null | undefined): {
  args: string[];
  dropped: string[];
} {
  const args: string[] = [];
  const dropped: string[] = [];
  const tokens = parseComposeUpArgs(raw);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    (keepsOldContainer(token) ? dropped : args).push(token);
    if (TAKES_VALUE.has(token) && i + 1 < tokens.length)
      args.push(tokens[++i]!);
  }
  return { args, dropped };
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
