# AGENTS.md

Agent-facing guide for **Deplo** - a deploy platform that turns repos and templates into Docker
stacks fronted by Traefik, on machines its users choose. Read this before writing code, then lean
on the deeper docs it links (this file points; it does not restate them).

- **`lib/graphql/schema.graphql`**: generated SDL, the API contract.
- **The USER manual is NOT in this repo.** It is [`DeploCloud/docs`](https://github.com/DeploCloud/docs),
  served at <https://deplo.build/docs>. Never add a user-facing page here.
- **Maintainers keep the other half of this brief private** (decisions, glossary, runbooks). When
  `../deplo-internal/agents/brief.md` exists beside this checkout, read it before writing code.

**Every count in this file is a snapshot of a moving tree** (46 Capabilities, 159 tables, 165 MCP
tools, 43 ADRs, the pin list). The rule they carry is the durable part; re-derive the number
before you rely on it, and fix the line here when it has moved:

```sh
node --import tsx -e 'const m=await import("./lib/capabilities.ts");console.log(Object.keys(m.CAPABILITY_META).length)'
node --import tsx -e 'const m=await import("./lib/mcp/tools/catalog.ts");console.log(m.MCP_TOOLS.length)'
grep -rho "pgTable(" lib/db/schema | wc -l   # tables
node -e 'console.log(require("./package.json").overrides)'
```

## Product principles

**Deplo gives a developer the cloud experience on a machine of their own choosing.** Connect a
repo, push, and it is live, with the platform doing the operations: builds, addresses,
certificates, databases, backups, rollbacks. **The user must never be required to know Docker,
SSH, TCP/IP, DNS or YAML**, not to start, not to get full value, not to dig themselves out of a bad
day. Consequences that bind every design and review decision:

- **No feature may make infrastructure knowledge a prerequisite.** A shell, an SSH key, a Docker
  concept, a DNS record hand-typed, a port chosen by the user, a compose file edited by hand: if a
  flow only works when the user reaches for one of those, it is unfinished, not done. The escape
  hatch may exist for experts; the _happy path_ must not need it.
- **Say it in the user's words, not the machine's.** Labels, copy and errors come from the world the
  audience already has - deploy, domain, database, logs, backup - not from the plumbing underneath:
  container, socket, reverse proxy, bind mount, daemon. A word the reader has to look up is a
  feature they will not use, and naming the product itself in jargon is the same mistake at the top.
- **Every feature is tested exhaustively and judged on UX/DX**, not just "does it function."
  "Generally useful, obvious, and safe for a non-expert" is the bar. Half a feature that assumes
  operator expertise is a regression against the mission.
- **Favor derived / live / automatic over manual.** Disaster recovery, backups, secrets, status,
  URLs - the platform should do the operational work for the user, using infrastructure they
  already have (e.g. the fleet itself), not ask them to stand up more (an S3 bucket, an external
  DB) as a precondition.
- **Every feature must earn its place in the UX and name its audience - one of exactly two.**
  Either it is **for the non-expert** (on by default, obvious, safe, delivers value with zero
  configuration) or it is **for the expert** (_advanced mode_: opt-in, behind an "Advanced"
  affordance, never on the first-run path). If you can't say which of the two a feature is for,
  it isn't designed yet.
- **Design for a team, not a lone operator.** Deplo's users are teams and companies as much as the
  solo developer. Assume several people with different Capabilities share one instance, and that
  whoever takes an action is not the instance owner. A flow that only works when you own the
  instance, or that expects someone to fix it by hand out of band, is broken for the audience Deplo
  wants. This axis is orthogonal to non-expert/expert: every feature answers both.
- **Don't build what nobody will realistically use.** Losing focus on Deplo's principles looks
  exactly like a stream of individually-defensible features that, long-term, almost no one turns
  on. Breadth is not the goal - being _far simpler than every competing platform_ is. "another
  platform has that setting too" is an argument _against_ shipping it, not for.

When weighing a design, ask: _would a competent developer who has never administered a server
succeed on the happy path, with the platform doing the operational heavy lifting?_ If not,
reconsider.

## This is NOT the Next.js you know

APIs, conventions, and file structure may all differ from your training data. **Read the
relevant guide under `node_modules/next/dist/docs/` before writing any code** and heed
deprecation notices. When instinct disagrees with the installed docs, the docs win. For
**Next.js 16 App Router + React 19** specifically:

- `params` / `searchParams` are **async** - `const { slug } = await props.params;`.
- Route components use the generated `PageProps<"/route">` / `LayoutProps<"/route">` types.
- Start from `01-app`, `03-architecture`, and `index.md` under `node_modules/next/dist/docs/`.

## Architecture: two planes, one inviolable boundary

- **Control plane** (this repo, TypeScript): UI, GraphQL API, data layer, deploy rendering.
- **deplo-agent** (Go binary, one per host, separate repo `DeploCloud/deplo-agent`): the ONLY
  thing that runs `docker` / shell / `fs` on any host. Reached over **gRPC + mTLS**, inside the
  **agent link** each server agent opens to the panel (ADR-0040).

**THE RULE (ADR-0006): the control plane NEVER touches a Docker socket or the host directly for
a per-app / host-coupled action.** Deploy, build, logs, console, metrics, files, stack
lifecycle, backups, backup destinations, volume copy and DB provisioning all
route `UI → GraphQL → lib/data/* → connectAgent(serverId) → agent`.

- `lib/infra/agent-client/connect.ts` `connectAgent(serverId)` is the sole entry (mTLS, the agent's
  key pinned at bootstrap), over the server's agent link and nothing else (ADR-0040): it waits briefly
  for a missing link, then the server is offline. Nothing dials a server, and no server of an
  updated instance keeps a port open.
  The Deplo host is itself "agent 0", **no in-process localhost shortcut**; local and remote take
  the identical path.
- **A server is known by its agent's key, never by its address** (ADR-0050). The door
  (`lib/infra/agent-link/`) runs the link's mTLS itself and pins the key of the stored certificate,
  so a certificate past its date still links and is rotated at once; the key rotates every 30 days
  (`lib/agent/cert-renewal.ts`), and a retired key or a second live link is a copy
  (`lib/data/servers/agent-identity.ts`). Nothing is unique by address, the host running Deplo is
  `servers.deplo_host` (`isDeploHostServer`), and `isThisMachineAddress` only judges an address
  someone handed Deplo, never which server is which.
  **A server agent belongs to one Deplo**: it stamps its CA's key and sets aside what another Deplo
  left (`ClaimServer`, `lib/data/servers/panel-claim.ts`), and every proxy orders from the authority
  Deplo names (`lib/deploy/acme-authority.ts`), Pebble only in `DEPLO_TEST_ACME_DIRECTORY` test mode.
- **A backup destination is a bucket OR a server's disk** (ADR-0019). Which agent handles one
  is the single seam `destinationServerId` in `lib/data/destinations/credentials.ts`: the DESTINATION's
  server for `kind: "server"`, the workload's for `s3`. Getting it wrong is silent - retention
  would dial the app's host for an artifact living elsewhere. Bytes for a cross-host store
  relay THROUGH the control plane (agents are a star, they cannot dial each other), as
  **ciphertext**: the age wrap happens in the SOURCE agent's pipeline next to gzip, so nothing
  here ever holds plaintext. `lib/data/backups/transport.ts` owns all three shapes.
- Compose is rendered control-plane-side as **opaque YAML** and shipped to the agent:
  `renderCompose` (single-image) / `buildComposeStack` (multi) / `traefikRouterLabels` (the only
  Traefik label grammar) / `portFor` (ADR-0001, the only port reader). **Never port routing /
  compose / gateway logic into Go.**
- The **agent never holds the encryption key** - the control plane decrypts secrets and sends
  plaintext inside the mTLS RPC (single-image YAML) or a 0600 `--env-file` (compose stack).
- **Fails clearly, no in-process fallback**: a mandatory `Hello` pre-flight; an unreachable agent
  is a hard error, never a silent local build. New RPCs are additive (contract stays `V1`); gate
  host features behind Hello `capabilities[]`.
- **The deployment screenshot browser has no network** (ADR-0039): it runs on the app's server
  agent in a `--network none` container, and the agent's vetted egress proxy is its only way out.
  Nothing renders a deployed page from the control plane.
- **A panel pins its agent** (ADR-0037): `deplo.agent` / `deplo.agentMin` in `package.json`. Deplo
  updates every server to the pin on its own; below `agentMin` a server is **unusable** and
  `connectAgent` refuses it. Only `openAgent` skips that gate, and only Hello, SelfUpdate, the
  health probe and the Deplo self-update may use it.
- **A release can require an update stop** (ADR-0041): `deplo.updateStop` / `deplo.requiresStop`
  beside the pin. Everything that says what Update installs reads `updateInfo.next` from the one
  decision in `lib/data/update-stops/decision.ts`, never `latest`. Every release requires v0.6.0 or
  a later stop, since nothing dials a server past it: `lib/version.test.ts` fails on an empty one.
  A server that can never link (too old to, or left behind there on a version Deplo never read) is
  **unusable** until its server agent is reinstalled, and one that has not linked yet until it
  does: `agentReach` in `lib/version.ts` says which, and `connectAgent` refuses only the first.
- **The control plane runs no `docker` of its own**: every build goes out through `runAgentDeploy`
  (`lib/deploy/agent-deploy.ts`), and `lib/infra/docker.ts` only reads the stderr a server agent sends back.

## Tech stack

Next.js 16 App Router · React 19 · TypeScript (strict) · Tailwind v4 (CSS-first) · shadcn/ui
(new-york) · Pothos code-first GraphQL over graphql-yoga · Drizzle ORM · Postgres · **Bun**
(package manager + runtime). **Better Auth IS the live login path** (ADR-0014) - its `user` model
is remapped onto the control-plane `users` table. Deploy execution is the Go agent over gRPC/mTLS.

## Repository layout - where a file goes

`tests/repo-layout.test.ts` holds the tree to this section: a new root entry, a flat `app/` folder,
a loose `lib/` file or a script nothing runs fails the suite. **Pick the folder before writing the
file**; widening an allowlist there is a decision to state in the commit, never a way to go green.

- **Root: only what a tool, GitHub or a public URL needs there** - the `ROOT` map in that test,
  each entry with its reason. `install.sh`, `install-agent.sh` and `uninstall.sh` stay because
  deplo.build and every installed panel fetch `raw.githubusercontent.com/.../main/<file>`.
  All three are GENERATED from `scripts/install/`: edit the parts there, then `bun run gen:installers`.
- **`app/`**: route groups, which never change a URL. `app/(dashboard)/[team]/` - every RSC page,
  under the team's slug (ADR-0031); Overview `page.tsx` is the one grid (projects → folders → apps)
  with drill-ins via `?project=&env=&folder=&q=&view=`. `app/(focus)/[team]/new` - the creation
  funnel. `app/(auth)/` - login. `app/(legacy)/<section>/[[...rest]]` - one stub per pre-team
  address, redirected into the team that owns the resource (`lib/legacy-redirect.ts`).
  `app/(scripts)/` - the install and uninstall scripts the panel serves. Flat, a fixed list:
  `api/`, `.well-known/`, `/setup`, `/register/*`, `/activate/*`, `/oauth/*`, `/welcome`,
  `/takeover`, `/moving`.
- `app/api/graphql/route.ts`: the single API endpoint. Other `app/api/*/route.ts` are the REST exceptions (below).
- **`lib/<domain>/`**: every new module goes in the domain folder it belongs to (or a new one
  named for the domain). The loose `lib/*.ts` files predate the rule and are a ratchet
  (`LOOSE_LIB`): the list only shrinks, so take a file off it when you move it.
  - `lib/data/*`: data layer (`import "server-only"`), **the security boundary**.
  - `lib/graphql/*`: Pothos builder, context, schema, `types/*` domain modules and the SDL.
  - `lib/deploy/*`: compose/label/port rendering · `lib/infra/*` - agent client ·
    `lib/agent/*`: mTLS PKI + generated ts-proto stubs.
  - `lib/db/*`: Drizzle client + `schema/` (`control-plane`, `auth`, `scheduler`, `columns`).
  - `lib/templates/*`: the template catalog client · `lib/instrumentation/` - what boot runs.
- **Origin, the extension of a hosting Deplo, has its own repo**, [`DeploCloud/extension-origin`](https://github.com/DeploCloud/extension-origin).
  Its slug, permissions and API address stay `hosting`: installed panels and billing systems rely on them.
  Nothing of it is in Deplo or its image: a hosting Deplo downloads its signed releases and updates to them
  by itself (`lib/extensions/preinstall.ts`), with no release of Deplo. Everything it shows or sells
  stays out of a standard Deplo: gate it on `isHostingProfile()` (`useHosting()` in the UI).
- `components/`: UI: `ui/` (shadcn primitives), `layout/`, feature folders.
- **Tests sit beside the module they test** (`foo.ts` + `foo.test.ts`). `tests/` is only for a
  guard that reads the whole tree (copy caps, font weight, the lockfile, this layout).
- **`scripts/`: only commands something runs** - `package.json`, the Dockerfile, CI or a doc
  names each one. A one-off probe, a benchmark or a rollout helper goes in the ignored `.scratch/`
  and is never committed; neither are test results, harness output or notes about one machine.
- **Contributor files live in `.github/`**: `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`,
  `CLA.md`, and the CLA bot's `cla/signatures.json`. Agent runbooks, decisions and the glossary
  live in a private repo, the user manual in `DeploCloud/docs`; neither comes back here.

## Commands (Bun) & environment

- `bun install` · `bun run dev` · `bun run build` · `bun run lint` (eslint).
- **Two TypeScripts, on purpose.** `tsc` is 7 (`@typescript/native`); the `typescript` package is
  the 6.0 API (`@typescript/typescript6`), which typescript-eslint, Next and `tests/font-weight.test.ts`
  still need. Bump with **Bun 1.4+**: 1.3 resolves that alias onto itself.
- **Formatting is Prettier, and it is automatic** - `bun run format` / `format:check`. The
  pre-commit hook (`.githooks/pre-commit` → lint-staged, wired by `bun install`) formats what
  you stage, and CI's lint job re-checks it, so **never hand-align code to match a file**: write
  it and let the hook settle the wrapping. `prettier-plugin-tailwindcss` also sorts the classes
  in `className`, `cn()` and `cva()`. Generated output is out of scope (`.prettierignore`:
  `lib/graphql/schema.graphql`, `lib/agent/gen/`, `lib/db/migrations/`), and the one-time sweep that
  reformatted the tree is listed in `.git-blame-ignore-revs`.
- **Required env to boot:** `DEPLO_DATABASE_URL` (Postgres - the app **fail-fasts at module
  load** if unset), `DEPLO_SECRET` (≥16 chars; derives every crypto key), `DEPLO_PUBLIC_URL`
  (sets the cookie `secure` flag + Better Auth https). See `.env.example`.
- **Tests:** `bun run test [file|dir ...]` - `node --test` + `tsx`, in-process against **pglite**
  (not Jest/Vitest, not real Postgres). Seed via `makeTestDb` + `__setTestDb`/`__resetTestDb`, drive
  inside `runWithIdentity({userId, teamId})`, use `*-test-helpers.ts` seeders (named to dodge the
  `*.test.ts` glob). `server-only-shim.cjs` no-ops the `server-only` guard.
  **A worker runs many files back to back** (`scripts/test.mjs`, one per core): each file is its
  own `describe`, and `makeTestDb` hands it the worker's one database, emptied. Env vars, `fetch`
  and scalar `Symbol.for` globals are put back after each file; anything else a test stubs or
  starts it must undo, or the next file inherits it. `--test-concurrency=1` replays one order.
  **Tests are offline** (`lib/test/offline.cjs`): anything but loopback is refused at once, so a
  fixture's fake agent fails fast - stub the agent, registry or `fetch` rather than reaching out.
- **DB (drizzle-kit, needs `DEPLO_DATABASE_URL`):** `bun run db:push` (dev, apply directly),
  `db:generate` (emit SQL + snapshot + `_journal.json` - commit all three; tests replay the
  journal), `db:migrate` (prod). Migrations **auto-apply at boot** via the `instrumentation.ts`
  hook (`lib/db/migrate.ts` → Drizzle migrator, idempotent, re-throws on failure); `db:migrate`
  stays available to apply them out-of-band.
- **CI is `.github/workflows/ci.yml`** - tests (split over runners with `bun run test --shard=1/6`), `tsc --noEmit` and `bun audit
--audit-level=high` on every push to any branch and every PR, plus a weekly audit run so a
  newly-published advisory turns the repo red on its own. **Lint is `lint.yml`**, never skipped:
  a commit green on it and on `ci.yml` is one developer mode offers as an update. The tests job must keep `DEPLO_DATABASE_URL` **unset** (the
  suite is pglite in-process; a real URL makes the lease/scheduler tests bind to it and fail).
  The types job runs **`bunx next typegen` first**: `PageProps` / `LayoutProps` / `RouteContext`
  are GENERATED globals under `.next/types` (which `tsconfig.json` includes), so they exist on
  any machine that has run the dev server and on none that has not - a bare `tsc --noEmit` on a
  fresh checkout reports ~65 phantom "Cannot find name" errors while every local run is green.
  `typegen` emits them without a build and needs no environment. Run it before `tsc` in a clean
  tree too.
  `docker-image.yml` is separate and still fires only on a `v*` tag.
- **`overrides` in `package.json` are pins with a reason, never preferences.** Three (the file
  is the list; this is why each one is there):
  - **Security**: `esbuild` - a transitive that still pulls an older, flagged copy into the tree
    when the entry goes (`drizzle-kit` and `tsx` both do). The three `@graphql-tools/*` pins went
    on 22 Oct 2026 with `graphql-yoga@6`, which names the patched majors itself, and `minimatch`
    on 19 Nov 2026 once `eslint` asked for 11 itself (the 3.x the eslint plugins keep is outside
    GHSA-g3hv-75wg-m249).
  - **Functional**: `graphql` (`^17.0.2`). The `@escape.tech/graphql-armor-*` packages still
    nest a 16 when it goes. Two copies of `graphql` and Pothos and yoga stop recognising each
    other's types.
  - **Functional**: `@peculiar/x509` (`^3.1.1`). `@simplewebauthn/server` 13 (passkeys) asks for
    1.x, and two majors share one `tsyringe` container: agent certificates stop issuing. It goes
    when the passkey plugin moves to the major `lib/agent/pki.ts` uses.
  - **Dedupe is now a TEST, not a pin.** The three `@codemirror/*` overrides went in September
    2026 once the tree deduped on its own, and `sharp` + `source-map-js` followed on 8 Oct 2026
    with the bump to `next@16.3.8`; `tests/lockfile-single-copy.test.ts` fails if a second copy comes
    back, which a stale override would never have told anyone.
    **Re-check every pin when you bump anything** - the rule is empirical, not historical: drop the
    override, `bun install`, and read `bun audit` (bare, not `--audit-level=high`, or a moderate
    hides). If nothing appears and no lower copy reappears, delete the entry rather than leaving a
    stale one. That is how `nanoid`, `sharp`, `protobufjs` and `brace-expansion` went in August
    2026, and `js-yaml`, `postcss` and `baseline-browser-mapping` in September: upstream had moved
    past all of them, and the `brace-expansion` pin had become actively harmful - it held v1 while
    `eslint@10`'s minimatch needs the v2 `expand` export.

## API layer (Pothos + yoga)

Single endpoint `app/api/graphql/route.ts` (thin) → `lib/graphql/yoga.ts`. One `SchemaBuilder`
(`lib/graphql/builder.ts`) with `@pothos/plugin-scope-auth`.

- **Add a query/mutation** in `lib/graphql/types/<domain>.ts` via `builder.queryFields` /
  `mutationFields`; object types via `builder.objectRef<DTO>(...).implement(...)`, inputs via
  `builder.inputType(...)`. **Resolvers stay THIN** - delegate straight to a `lib/data/*`
  function. There is **no `lib/actions` dir and no `"use server"`**; former server actions were
  folded into resolvers.
- **A new module registers only if you add `import "./types/<name>";` to `lib/graphql/schema.ts`**
  (alphabetical, side-effect import).
- **Regenerate SDL after touching any `types/*`: `bun run gen:schema`**, which is
  `NODE_TEST_CONTEXT=1 node --require ./lib/test/server-only-shim.cjs --import tsx
scripts/gen-schema.ts`. Both halves of that prefix are load-bearing: the shim
  answers `MODULE_NOT_FOUND: server-only` (the builder pulls in `lib/data/*`, whose
  real entrypoint throws outside a Next build, and it is the same shim the test
  runner preloads), and `NODE_TEST_CONTEXT` answers the fail-fast in `lib/db/pg.ts`,
  which throws at module load without a database URL.
  `lib/graphql/schema.graphql` is generated output, **never hand-edit**. No hook runs it; CI's Types job
  regenerates it and fails on any drift.
- **An API break lists itself** (https://deplo.build/docs/api-reference/stability).
  `lib/api-contract/contract.test.ts` compares the SDL and the MCP tools with the last stable
  release's snapshot; a removed or renamed name, a new required argument or a narrowed enum fails
  it until `lib/api-contract/breaks.ts` names the change and why, which the release notes print
  under Breaking. From 1.0 a break needs a major: deprecate first (2 minors, 90 days).
  A surface still in Beta starts its description with `Beta:` and is outside the promise.
  A REST route another version calls (a server agent, another Deplo, a stored install command)
  is kept for the whole major too: https://deplo.build/docs/api-reference/rest names them.
- Validation = **Pothos arg requiredness** + hand-rolled cleaners (`cleanName`,
  `normalizeHexColor`, `validateUsername`). Zod is for **schemas a machine reads**: every
  `lib/mcp/tools/*` input shape (that is what MCP publishes), plus `types/auth.ts`.
  Don't reach for it to validate a GraphQL arg.
- Auth mutations (`login`/`logout`/`completeSetup`, `types/auth.ts`) are intentionally **public**
  (no `authScopes`) and keep their rate-limiting; the route owns cookie writes.
- graphql-armor limits (depth 12 / aliases 30 / cost 5000) live only in `yoga.ts`.
- **Stays REST** (`app/api/*/route.ts`), and each one is grouped by what authenticates it -
  a new route joins one of these groups or it is a GraphQL field instead:
  - **Session cookie** (`getCurrentUser()`, no bearer token): `apps/[id]/upload` (raw archive),
    `.../logs` (SSE), `.../attach`, `databases/[id]/logs` (SSE), `databases/[id]/attach` (SSE
    siblings of the app routes - reuse `lib/logs/session.ts` + `lib/attach/session.ts`),
    `backups/[runId]/download`, `backups/restore-upload`, `extensions/packages` (a `.depx`,
    instance admin), `extensions/[id]/token` and `extensions/[id]/call` (an extension page's
    Shell; `call` also needs the Extension Context Token, bound to that session), `node-versions`,
    `database-versions`, `registry/images`, `github/callback|setup`,
    `deployments/[id]/screenshot` (run under the deployment's own team, so a tab on another team
    still loads it), `logo/[kind]/[id]` (an uploaded App or database logo, same rule; pages carry
    its URL from `logoSrc`, never the image, and an SVG answers under a sandbox CSP).
  - **A signature or a URL token, never a cookie**: `github/webhook` (HMAC over the body),
    `git/webhook/[token]` (the URL token names the provider - sniffing headers would let the
    caller pick the verification rule), `agent/bootstrap` (one-shot enrollment token),
    `login-link/[token]` (single use, 2 minutes: opens a customer's session, never one of staff),
    `extensions/[id]/hooks/[hook]/[[...rest]]` (an extension's incoming webhook: the address carries
    the secret, derived from `DEPLO_SECRET` in `lib/extensions/webhooks.ts`; a `public` one, only of
    the extension that ships with the profile, goes by slug and its worker checks the caller's key),
    `takeover` (Bearer `DEPLO_HOST_BOOTSTRAP_TOKEN`, dialed by the host's takeover unit),
    `deplo-move/[step]` (Bearer move code, bound to the new Deplo that first used it - ADR-0035).
  - **Better Auth's own surface**: `auth/[...all]`, mounted whole and gated shut (see below).
  - **The agent link's inner mTLS**: `/api/agent/link` (ADR-0040) is not a Next route. The link
    listener (`lib/infra/agent-link/`) serves it, and the handshake inside the WebSocket decides.
  - **Unauthenticated on purpose**: `health` (liveness, reads nothing), `offline` (the
    page Traefik's last-resort router serves when no app's own router is up: it answers
    503 for a hostname this Deplo holds and 404 for one it does not, and reflects
    nothing from the request) and
    `agent/release/[file]`, which redirects to the agent binary this Deplo pins on its GitHub
    release (streaming it through the panel clogged it for everyone; only a developer-mode build
    is streamed, and the agent checks the release's own sha256), and
    `avatar/[style]/[preset]/[seed]`, which renders a deterministic picture from the path and
    reads nothing - onboarding shows the picker before an account exists. Its styles and presets
    are a FIXED list (`lib/apps/avatar-shared.ts`): four packs plus `initials`, each preset one
    of DiceBear's own published option sets - never a free-form option, never a style off the list.
    `brand/[image]` serves the instance's logo and icon (ADR-0056): the login and the emails
    show them before any session; an SVG answers under the same sandbox CSP as `logo/[kind]/[id]`.
    `extensions/[id]/ui/[[...path]]` serves an extension page's `dist/` and `static/`: its frame
    is sandboxed with an opaque origin, so it sends no cookie, and every answer carries
    `sandbox allow-scripts`.
    Also the GETs that serve files a stranger must read: `app/(scripts)/*` (the install and
    uninstall scripts and the agent binary) and `app/.well-known/*` (OAuth and MCP discovery).
    A write never joins them.
  - **An API token** (`Authorization: Bearer deplo_<secret>`): the three below.
    **The three API-token routes** re-enter the normal gates via `runWithIdentity` and
    never bypass them with a hand-rolled capability check:
  - `apps/[id]/deploy-hook/[token]` (the **deploy hook**): a webhook sender can't compose a
    GraphQL query, so it POSTs a URL and lets `redeploy` apply the gates.
  - `migration/export` (ADR-0034): another Deplo streaming one of this team's volumes for a
    migration - bytes, which GraphQL cannot carry. `lib/data/migration-export/` owns the gate.
  - `mcp` (the **MCP server**, ADR-0021): JSON-RPC, not GraphQL, because that is what AI agents
    speak. Every tool is a row in `lib/mcp/tools/` whose GraphQL document runs **in-process**
    against the same schema via `lib/mcp/execute.ts`, so the gates are literally the same code.
    Adding a tool is adding a row; adding an authorization check there is a bug - it belongs in
    `lib/data/*`. Regenerate nothing, but keep `lib/mcp/tools.test.ts` green: it validates every
    document against `lib/graphql/schema.graphql`, which is what stops a renamed field from silently
    breaking all 165 of them (`MCP_TOOLS` in `lib/mcp/tools/catalog.ts`).
    **The list has a ceiling** (ADR-0052): a new setting joins its `update_*` tool's fields,
    a rare one is `graphql_mutate`'s, and raising the pinned count in that test is a decision
    to state in the commit.

## Data & mutations (the security boundary)

- **Reads:** `lib/data/*`, wrapped in React `cache(async …)`, call `requireActiveTeamId()` and
  filter every query by `teamId`. **Never accept `teamId` or `userId` as a parameter** - resolve
  internally. Never select `*_enc` / `*_hash` columns into a DTO.
- **Mutations:** `const { teamId, userId } = await requireCapability(cap);` (don't also call
  `requireActiveTeamId`). Scope every row-targeting `UPDATE`/`DELETE` with
  `and(eq(t.id, id), eq(t.teamId, teamId))` so a cross-team id hits 0 rows; confirm via
  `.returning()` length or an `xInTeam` probe. ids via `newId("prefix")`, timestamps via
  `nowIso()`; multi-row writes in `getDb().transaction`.
- **Keep BOTH gates (defense in depth):** the field `authScopes` (introspectable contract) AND the
  `requireCapability` / `requireInstanceAdmin` call inside the `lib/data` function (the real
  boundary - `lib/graphql/context.ts` is a convenience snapshot, not the boundary). Resources
  under a **folder** need a second gate: `await requireFolderCapabilityForApp(appId, cap)`.
- Auth helpers: `getCurrentUser()` (nullable), `assertUser()` (**throws** - resolvers/data),
  `requireUser()` (**redirects** - RSC/pages). `recordActivity(...)` runs **outside** any open
  transaction (own connection; deadlocks pglite otherwise) and is fire-and-forget - but not
  silently lossy: it retries the insert once, and an entry it still could not write becomes a
  visible "N activity entries could not be recorded" row on the next successful write. A gap in an
  audit trail has to be legible **in the trail**, not only in stderr.
- **Capabilities are FINE-GRAINED (46)**: one action each, catalogued with labels,
  descriptions, search keywords and browse categories in **`lib/capabilities.ts`**
  (`create_apps`, `deploy_apps`, `delete_apps`, `open_app_console`, `rollback_apps` vs
  `control_apps`, `create_databases`, `restore_backups`, `manage_tokens`, `manage_mcp`,
  `organize_folders`, `manage_previews`, `view_logs`, `manage_roles`, `delete_team`, …). `view` is the always-on
  floor; plus instance-wide `instanceAdmin` and the orthogonal grants `canExposePorts` /
  `canMountHostVolumes`. **Never add a capability that covers two actions**, if an admin
  might want them apart, they are two. Picking the right one at a call site is the whole
  point: `deleteApp` is `delete_apps`, not `deploy_apps`.
  The eight coarse names (`deploy`, `manage_infra`, …) are RETIRED - migration 0056 expanded
  every stored row via `LEGACY_CAPABILITY_EXPANSION`, and since 0.9.0 the API refuses them
  with an enum error. Never reintroduce one.
- **`canMountHostVolumes` gates EVERY way out of the container, not only a path.** A compose
  stack is user-written YAML shipped to the agent almost verbatim, so `privileged`, `cap_add`,
  `devices`, `pid|ipc|uts: host`, `userns_mode`, an unconfining `security_opt`, `cgroup_parent`
  and `device_cgroup_rules` reach the host exactly like a bind mount of `/` does.
  `composeHostPrivilegeKeys` (lib/deploy/compose-lint/host-privileges.ts) is the detector, and both
  compose write paths (`createApp`, `updateAppSource`) put it behind the same grant as
  `composeHasHostBindMount`. Adding a compose key that escapes the sandbox means adding it to
  that list, and HARDENING is never gated (`no-new-privileges`, `cap_drop`, `read_only`), because
  a permission prompt in front of the safer choice is one people learn to route around.
- **An Environment owns a network, and nothing crosses it** (ADR-0028). A stack deploys onto
  `deplo-env-<environmentId>`, or `deplo-team-<teamId>` when the app has no Environment (top
  level or in a folder - folders never change the network). A preview gets its own. The name
  comes from ONE seam, `lib/deploy/network.ts` (`appNetwork` / `previewNetwork` /
  `deployNetwork`); never re-derive it. A managed database takes the same placement
  (`databases.environment_id`), so one rule covers both.
  **The compose KEY stays `deplo` and only its `name:` changes**, so a hand-written
  `networks: [deplo]` needs no rewriting of the service. `buildComposeStack` is still THE
  choke point: `aliases:` dropped, and every top-level key that RESOLVES to a network DEPLO
  OWNS - the platform's own OR another tenant's `deplo-env-*` / `deplo-team-*` /
  `deplo-preview-*`, by key or by `name:`/`external.name` (`sharedNetworkKeys`) - COLLAPSES
  onto the single `deplo` key. Rewriting beats refusing: the same YAML arrives from an import.
  **A service that declares no `networks:` joins `default`**, so a `default` aimed at another
  Environment's network is a join like any other. Every rule here reads that shape.
  **`network_mode:` is an ALLOWLIST (`none`, `default`), because every other value is a
  network NAME** - `network_mode: deplo-env-<id>` joins with DNS while `networks:` stays
  empty. It is refused AT THE RENDER when it names a network Deplo manages (the platform's own with a
  compose project prefix included, so `traefik_deplo-socket` counts) or when it interpolates
  `$VAR` (braces optional - `$$` is compose's own escape and interpolates nothing): the
  value can come from the env-file, so no reading of the authored text sees it. A network
  Deplo manages includes another tenant's `deplo-<slug>_default` and the proxy's
  `<project>_deplo-socket`, but NOT somebody's own `myapp_deplo`.
  **EVERY service joins the stack's network, not only the routed ones** - a worker with no
  domain is still the app and still has to reach its Environment's database. Declaring
  your OWN networks does not opt out (`frontend`/`backend` is organisation, and reading it
  as "leave me alone" cut most stacks off from their own database); they are kept AND the
  Environment's is added. Exactly three stay off: a network marked `internal: true` (the
  one real request to be sealed), a `network_mode:` service (nothing to join), and one
  holding a RESERVED name - left off rather than refusing a render, since `postgres` is an
  ordinary name for a stack's own database, and the stack then keeps a private `default`
  so it is not split in two. A ROUTED service is wired regardless, or its domain answers
  nothing. **`composeNamesOnNetwork` is what a clash guard must ask** - never
  every name the YAML claims, which counts services the renderer never puts on the network and
  refused moves naming a container that is not there.
  **The reserved-name list is what Traefik still resolves by DNS.** It sits on every tenant
  network and dials `tcp://docker-socket-proxy:2375` and `http://deplo:3000`, so those names
  stay claimable and stay refused (`composeClaimsReservedName` early at save,
  `serviceReservedClaim` at render). The claim is case-insensitive and covers `hostname:`,
  because Docker's DNS registers it exactly like a service name. A managed database's
  `db-<slug>` is checked against the databases sharing that NETWORK, not the whole server.
  Inside one Environment two stacks may still claim one name; the deploy warns
  (`nameClashes`), it does not refuse.
  **A stack with `deploy.replicas` deploys beside itself, and its stand-in takes no live name.**
  `standInStack` (lib/deploy/compose-stack/stand-in.ts) renders the stack once more with every
  service as `<name>_next`: on the Environment's network a stand-in answers only to that, so other
  stacks reach the live release until it is replaced, and on the stack's own networks (a second
  set, per compose project) it keeps the service's name. `stackOverlapBlocker` is the one rule for
  "can this stack run twice": no named volume, host path or published port on ANY service, and
  nothing that fixes a name or an address. A stack it stops deploys in place and the deploy says
  why. Gated on the agent's `deploy.overlap.stack`.
  **The agent has no fallback**: it creates the network the request names - refusing a name
  that is not a tenant's - and connects Traefik to it, including after the `--force-recreate`
  a Traefik config apply does. The control plane gates the deploy on the agent's
  `deploy.network` capability, so an old agent is named rather than failing at `compose up`.
- **`canMountHostVolumes` gates the top-level `volumes:` block too**
  (`composeMountsForeignStorage`). `composeHasHostBindMount` reads SERVICE mounts and calls a source
  a host bind when it starts with `/` or climbs with `..`; a NAMED volume is neither, so this one
  covers `external: true` or a pinned `name:` (an EXISTING volume, and the volume names are
  deterministic) and `driver_opts` that bind a host path. Read on the AUTHORED compose, so Deplo's
  own render-time entries never trip it.
- **A preview base domain belongs to one team too.** A preview host never enters `domains`
  (`previewHost` builds `<slug>-pr-<n>.<base>` straight into a router, `letsencrypt` by default), so
  `assertHostnameNotAnotherTeams` cannot see it. `assertPreviewBaseNotAnotherTeams` is its twin, and
  it compares the whole ZONE in both directions: equal, ancestor or descendant is one team's claim.
- **A HOSTNAME belongs to one team.** `domains` is unique on `(name, coalesce(path_prefix,''))`,
  not on `name`, so one team can serve `app.com` on `/` and `app.com` on `/api` from two apps -
  that is a feature and it stays. Across teams it is not: `assertHostnameNotAnotherTeams`
  (lib/data/domains/hostname-claim.ts) refuses it on `addDomain` AND on the rename in `updateDomain`. Any new
  writer of `domains.name` needs it too.
- **`deplo/` is Deplo's image namespace.** Every build is tagged `deplo/<key>:<deployment>` on a shared
  server, so an image a user writes there (stack service, image app, database) runs another app's build.
  `deploImageClaim` (lib/deploy/deplo-image.ts) refuses it at save, render and deploy, a namespace filled by
  a variable included; only the name Deplo gives a service it builds passes. A new image writer needs it too.
- **Roles are per-team ROWS** (`team_roles`, `lib/data/roles/`), not TS presets: three
  editable/resettable defaults (Owner locked at full access) plus the team's own. A role edit
  re-writes `membership_capabilities` for its members in the same transaction, so **every
  authorization check stays a read of the member's effective capabilities**, never resolve a
  role at check time. `memberships.role` is the RANK (`owner` outranks); `role_id` NULL =
  hand-picked "Custom" set. New teams need no seeding call: `ensureTeamRoles` is lazy.
- **An API token may EXPIRE** (`api_tokens.expires_at`, NULL = never, which is what every token
  minted before it existed still is). Enforced in `identityForTokenRow` - before the team is
  picked, before the membership read, before the usage stamp, so one comparison covers GraphQL,
  MCP and the deploy hook at once. A new token defaults to 90 days in the editor; nothing sweeps
  an expired row, because the list has to be able to say _why_ a credential stopped.
- **`teams.mcp_enabled` defaults to TRUE for a new team** (migration 0146, reverting 0106;
  existing teams keep whatever they have). A token is required either way, so the switch was
  never what made `/api/mcp` safe - it is the team's kill switch, one click away on the MCP
  screen.
- **id prefixes not to confuse:** `prc_` = Project _container_, `prj_` = **App** (the deployable
  app, legacy mint); `environ_` = Environment, `env_` = env-**var** row; `role_` = a team Role;
  `deplo_` = raw bearer secret (sha256 at rest); `dmove_` = a **move code** (ADR-0035), never a token.

- **A Deplo move freezes the NEW Deplo while its database copy commits** (ADR-0035). Then
  `instanceFrozen()` (`lib/data/deplo-move/freeze.ts`) refuses every mutation (wrapped once on the
  schema, so MCP is covered), every REST write and every background tick - **a new background job or
  write route checks it too**. The old Deplo is never frozen. And **a new table is a decision**:
  classify it in `lib/deplo-move/tables.ts` (copied, re-keyed, skipped or local), or the guard test
  fails and the move would lose it; a new column naming a server is remapped automatically.

## Persistence, secrets, auth

- **Postgres is the only control-plane store** (`lib/db/pg.ts`, one bounded pool). There is **no
  JSON/document store** - the old `deplo_state` JSONB was fully normalized into 159 tables (146
  under `schema/control-plane/`, plus 12 Better Auth and 1 scheduler); **never add a JSONB
  column** (nested → child table, list → ordered/junction table). The `jsonb` columns in
  `schema/auth.ts` are Better Auth's own and are not a precedent. `*_at` columns use
  the `isoTimestamptz` custom type, never plain `timestamp` (Better Auth tables aside).
- **`DEPLO_SECRET` derives every key** via `deriveKey(purpose)`: `secrets` (AES-256-GCM), `session`
  (HMAC), `state` (CSRF), `agent-mtls-ca` (CA seed), `better-auth`, `extension-context` (the
  Extension Context Token, `lib/extensions/context-token.ts`), `extension-webhook` (the secret in a
  webhook address, `lib/extensions/webhooks.ts`). Rotating it is destructive -
  all `*_enc` become undecryptable, all sessions invalid, every agent cert re-mints. No key
  versioning.
- **Three decrypt entry points, and picking the wrong one is silent.** `decryptSecret` is
  best-effort and answers `""` for BOTH "empty value" and "will not open" - fine for a masked
  display, wrong anywhere the answer is acted on. Use **`decryptSecretOrThrow(payload, what)`**
  wherever `""` would be used as a real value (the deploy edge, cron env, destination credentials,
  a git token), and `tryDecryptSecret` when you need to branch on the difference yourself.
- **Secrets are write-only / masked with no reveal path for the client.** `*_enc` ciphertext is
  never projected into DTOs; masked values decrypt only via `manage_env`-gated `reveal*` calls or
  at the deploy edge. **Never add a "show secret" affordance.** Anything RESOLVED into a rendered
  stack is masked on the way out by `redactComposeForDisplay` (`lib/deploy/compose-redact.ts`) -
  env values AND the basic-auth htpasswd label, which rides a Traefik label rather than
  `environment:`.
- **Every env layer carries its `plain`/`secret` type, and the type is REQUIRED**
  (`EnvEntryType` in `lib/deploy/env-resolve.ts`). A preview of a FORK inherits none of the
  app's values and drops every secret-typed preview override, because the pull request's code is a
  stranger's; the filter reads `type`, so a
  loader that did not project the column would pass secrets through it. Requiredness is the
  guard: a new loader that forgets does not compile.
- **Passwords are `scrypt$<N>$<r>$<p>$<salt>$<hash>`, async, with the cost as a stored parameter.**
  Raising `SCRYPT_PARAMS` in `lib/crypto.ts` is a one-line change: `verifyPassword` reads each
  hash's own parameters, the pre-parameter 3-field form still verifies, and `login()` re-hashes a
  weaker one in place on the next successful sign-in (`passwordNeedsRehash`). Both helpers are
  **async on purpose** - scrypt at this cost must not run on the event loop.
- **Every password a person CHOOSES gets two gates:** `assertPasswordPolicy` (sync, shared with
  the strength meter) and `await assertPasswordNotPwned` (`lib/pwned-password.ts`, the Have I Been
  Pwned range API, k-anonymous and **failing open** so no-egress instances still work). Both run on
  account creation, change-password, the admin reset, basic auth and a database's engine
  password. The one carve-out is a GENERATED credential: a database password
  Deplo mints itself is `randomToken(24)`, which is base64url and would fail "at least 1 special
  character" about a third of the time, so the policy bounds only a password a person typed.
  Better Auth's own `/api/auth/*` endpoints are covered by the
  `haveIBeenPwned` plugin instead - Deplo's writes never reach them. External credentials
  (registry, SMTP, S3, git tokens) are deliberately NOT checked: Deplo cannot rotate them, so a hit
  would only break a working integration.
- **htpasswd credentials are bcrypt** (`htpasswdLine`, async like `hashPassword` and for the same
  reason). The hash lands in the proxy's compose file ON THE HOST, so it is a slow one. Nothing on
  this side verifies these hashes, so there is no legacy format to keep reading.
- **Every user-supplied outbound address goes through `lib/outbound-url.ts` first**
  (`assertSafeOutboundUrl` / `assertSafeOutboundHost` for a bare SMTP host). S3 endpoints,
  notification webhooks, push endpoints, git base URLs and a deploy button's compose URL
  (`lib/templates/from-url.ts`, every redirect hop re-checked) are all on it; reaching inside the
  deployment is an `allowPrivateEndpoint` flag gated on `requireInstanceAdmin`, never on a team
  capability. A new `fetch` to an address a user typed is a hole until it is on this list.
  Such an address is dialed with `fetchPublic` (or `publicOnlyDispatcher` / `publicOnlyHttpsAgent` for a
  client that takes its own), which checks the address again at connect time, so DNS that turns
  private after the first check, or a redirect, cannot reach inside.
  **Exactly one exemption**, named in that file: `probePanel` (`lib/data/instance-settings/panel-probe.ts`)
  dials the panel's OWN address, which is legitimately private on plenty of installs, so it asserts
  `requireInstanceAdmin` at the dialer instead. There is no second exemption.
- **The rate limiter (`lib/security.ts`) is Postgres-backed and `async`.** One UPSERT per attempt,
  so it survives a restart and works across instances; it **fails open** when the database is
  unreachable (a limiter that locks everyone out on a DB blip is worse than one that stops
  counting). `sweepRateLimits` runs in the maintenance sweep. A per-ADDRESS key comes from
  `clientAddress()` (`lib/http/client-address.ts`) and nowhere else: the last `x-forwarded-for` hop
  (the one Traefik appended, or Cloudflare's own through the panel's tunnel, ADR-0042, whose
  connector skips Traefik for exactly this), and `cf-connecting-ip` only when that hop is Cloudflare. Every other
  forwarded header is the caller's to write.
- **Better Auth is the live auth path** (ADR-0014, migration 0055): session cookie
  `deplo.session_token` (a real `session` row, `__Secure-` prefixed over https), configured in
  `lib/auth/better-auth.ts`. `deplo_team` still remembers the last team visited (ADR-0031) and
  stays Deplo's own.
  Three settings are load-bearing: `user: { modelName: "users" }` (its `user` model IS the
  control-plane table, never stand up a second one), `password: {hash, verify}` wired to Deplo's
  scrypt (change it and every credential dies), and `disableSignUp: true` (Better Auth must never
  INSERT into `users`, which has NOT NULL columns it knows nothing about). The credential lives on
  `account.password`; `users.password_hash` is GONE - revoking sessions
  is `revokeAllSessions(userId)`. `lib/auth/` keeps its exported surface; only its internals moved.
- **The Better Auth route is mounted WHOLE, so its account surface is gated shut.** `/api/auth/*`
  has to exist for OAuth, and that also publishes a complete second account API. Three middlewares
  in `lib/auth/better-auth.ts` close what Deplo drives itself - `twoFactorGate`, `passkeyGate` and
  `deploOwnedGate` (`isDeploOwnedAuthPath`: sign-in/sign-up, change/set password, change email,
  update/delete user, the session list and the password-reset pair). All three discriminate on
  `ctx.request`, which exists only for a real HTTP call, so `auth.api.*({ body, headers })` from
  `lib/auth/` and `lib/data/*` is untouched. The reason is always the same: Deplo's own sign-in is
  the ONLY path that limits per ACCOUNT, raises `failed_logins` and refuses a suspended account -
  the plugin's endpoint has an in-memory limiter keyed on the client address and nothing
  else. **Adding a Better Auth endpoint means deciding which side of that list it is on.**
- **2FA is a POLICY, not a ninth capability.** `teams.require_two_factor` /
  `team_roles.require_two_factor`, both default false. Unmet ⇒ the member resolves NOTHING in that
  team, UI and bearer API alike. The gate is exactly two calls in `lib/membership.ts` -
  `membershipFor` (mutations + `authenticateToken`) and `requireActiveTeamId` (every read), and
  both are needed: reads never touch `membershipFor`. It raises `TwoFactorRequiredError`, which the
  dashboard layout catches to return a lock screen INSTEAD of its children.

## UI conventions

**Font weight never changes with interaction state: bold stays bold, normal stays normal.**

**Nothing jumps: a height that changes animates**, on a page as much as in a modal. `Collapse`
(`components/shared/collapse.tsx`) opens and closes, `AnimatedHeight` follows content that changes;
`tests/height-animates.test.ts` guards it.

**Never a modal over a modal.** One opened from another takes its place and gives it back, still
filled in, when it closes: `components/ui/overlay-stack.ts`, already in `dialog.tsx` and `sheet.tsx`.

**A row that scrolls sideways fades the edge it hides**, never an item cut in half: `ScrollFade`
or `useEdgeFade` (`components/ui/scroll-fade.tsx`). A box with a frame (a bordered table, a code
row) keeps its edge; `tests/scroll-fade.test.ts` names each one.

**On frosted glass a button is never a solid fill.** Inside anything with `backdrop-blur`, a ghost,
secondary or outline `Button` fills and hovers with the text colour at low strength (white on dark,
black on light) from `app/globals.css`; everywhere else colours stay opaque. A frosted menu, popover
or palette carries `glass` (in `MENU_SURFACE`), which turns its hovers, chips and dividers the same way.

## UX philosophy to preserve

- **Everything is scoped to the active team, and the URL is what names it** (ADR-0031):
  `/<team slug>/apps/web`. Paths are written FLAT in the code and take the prefix only at the
  navigation boundary - `withTeam()` inside `components/ui/link.tsx` and `lib/nav.ts`, which
  eslint makes the only way in. The `deplo_team` cookie is now just "the last team visited".
  **Servers are the shared cross-team resource**: they carry `all_teams` plus a `server_teams` grant
  list, team reads filter them (`listServersForTeam`), and only an instance admin writes them. Never
  team-scope a server record.
- **A Project is an "advanced folder" with an environment dropdown - it has no page of its own.**
  It is browsed only on the Overview drill-in (`app/(dashboard)/[team]/projects/*` are redirect stubs);
  each Environment owns its own Apps and shared vars.
- **Every mutating action is capability-gated and enforced server-side.** UI `hasCapability` checks
  are cosmetic (hide/disable); the authoritative gate is `requireCapability` in the data layer.
- Secrets are write-only, status is live, Preview/app URLs are computed - favor derived-and-live
  over stored-and-stale.

## Vocabulary discipline

**The product is written `Deplo`, with a capital D - always, everywhere prose is read.** Docs,
comments, commit messages, issue templates, log-facing sentences: capital D, no exceptions.
**In text a USER reads (UI copy, error strings, emails) the name is the instance's brand**, `{brand}`
in a message (ADR-0056): "Deplo" stays only in Updates, Version, About, the usage statistics card and
the machine tokens below. Lowercase `deplo` survives only where it is a MACHINE token that something matches on

- the npm package name, the `deplo` Docker network and compose key, the `deplo-agent` binary, the
  `deplo_` id prefix and `deplo.*` labels, the `deplo` Postgres role, `deplo.build`, `DeploCloud/deplo`,
  the `[deplo]` log prefix, and paths like `/opt/deplo` (the WebAuthn `rpName` and TOTP issuer take the brand). If
  changing the case would change what a program does, it stays lowercase; if a person reads it as a
  sentence, it is `Deplo`.

Use **the glossary's exact terms**; avoid their banned synonyms. **App** (the deployable unit, never
"service"/"project"; a bare compose "service" is a different thing) · **Project** (the
container-folder, never container/group/folder) · **Capability** in code and the API (never
scope/grant); UI copy and the manual say **permission**, the word users already know ·
**server agent** / "the owning server" (never bare agent/node/worker/daemon) ·
**active team** (never current/selected) ·
**Environment** (never "env target"). If a concept isn't in the glossary, you're probably inventing
language - reconsider, or note the gap.

**Never define the product in jargon.** Deplo is not described to anyone - user, agent, reader - as
"self-hosted", "self-hosting", "a Docker manager" or "a control panel". It is a deploy platform that
runs on a machine you choose. See "Product principles" for why the words are the product.

## Languages

**The panel speaks six languages (ADR-0054): `en`, `it`, `es`, `de`, `fr`, `pt-BR`.** next-intl with
no URL prefix; copy lives in `lib/i18n/messages/<locale>/<area>.json`, and English is the source.

- **Whoever adds or changes a message writes it in all six, in the same commit**, after reading
  `lib/i18n/glossary/<locale>.md`. No pipeline, no translation job.
- **App, Environment, Project and deploy stay English** in every language, and a message names the
  product `{brand}`, never "Deplo" (white-label renames it).
- **A new server error a person reads is `userError("key", params)`**: English for API tokens and
  MCP, the session's language in the panel. Plurals are ICU; dates, numbers and sizes go through
  `useFormats()` (`lib/i18n/format.ts`), never a hard-coded `en-US`. Client code outside React
  (an upload, a fetch fallback) reads `clientText()`.
- **New classes are logical** (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`/`text-end`).
  `tests/logical-classes.test.ts` and `tests/copy-in-messages.test.ts` are ratchets: they only go down.
- Every language is offered in every picker; `lib/i18n/catalog.test.ts` holds each one at 100% of
  the English keys.

## Working rules

- **New behaviour ships with its tests, in the same commit.** A feature or a fix that changes
  behaviour and adds no test is unfinished; if it genuinely cannot be tested, say so in the
  commit body.
- **Docs live in another repo, and they ship with the feature.** The user manual is
  `DeploCloud/docs` (Fumadocs, `content/docs/**/*.mdx`), served at <https://deplo.build/docs>.
  Never add a user-facing page here. Every feature, changed behaviour or renamed control ends
  with **one question to the operator: "does this need a docs page?"** - inside the plan when
  the task has one, otherwise before the task is called done. Never write docs without that
  answer, and never skip the question because the change "looks internal". `git pull` before
  touching it (that repo moves under you), and follow its own `AGENTS.md` for how a page is written.
  **A docs page is wired into the UI in the same task, without asking.** Every relevant tooltip
  (`docs=` on `InfoTip` / `FieldLabel`) and description (an inline `<DocsLink>`) gets a "Learn
  more" to its section: a topic in `lib/docs.ts`, then `scripts/check-docs-links.mts` green.
- **A new feature takes extensions into account.** Classify it in the same commit: a new Capability
  gets an action in `lib/extensions/catalog.ts` or is never granted to an extension, a new alert
  key gets its event (or `null`) in `EVENT_OF` (`lib/extensions/events.ts`), and a data action an
  extension reaches works with nobody on the request (ADR-0053). The names live in
  `@deplocloud/sdk` too, and the tests beside those two files fail on anything left out.
- **Commits = Conventional Commits with a scope**: `type(scope): imperative lowercase summary`
  (`feat(apps): redeploy a stack from the app page`). **Title 50 characters or fewer, no trailing
  period.** Body only when the why does not fit the title, 2-3 lines at most.
- **Comments are few and short - hard cap about 3 lines per block.** No file-header essays, no
  design narratives, no numbered rationale lists, no art direction above an illustration. Where a
  feature has a docs page, one link replaces the explanation
  (`// https://deplo.build/docs/guides/data/backups-and-restore`). Cite an ADR in one line when it is
  the reason; pragmas, `@ts-expect-error`, `eslint-disable` and its paired `eslint-enable`,
  `/* GraphQL */` and `ponytail:` markers are code and stay untouched.
- **Never name a competitor in source.** Not in a comment, not in a string, not in UI copy: Deplo
  does not say who it learned from. The only names that stay are functional - a build tool
  (`nixpacks`, `railpack`), an image ref, and the source system of the migration importer, which
  the user has to recognise to use it.
- **Never bump the version on your own initiative.** A finished task is a commit, not a release:
  no `chore(release):` commit and no tag unless the owner explicitly asks for one. A release's
  notes come from `node --import tsx scripts/release-notes.mts <last stable tag>`.
- **Stop what you start.** Any build or server you launch to work a task (dev server, test server,
  watcher, Playwright harness, a throwaway control plane on another port) MUST be stopped once the
  task is 100% done: `kill <the PID you spawned>`, **never `pkill -f next-server`** (it kills
  deployed apps).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
