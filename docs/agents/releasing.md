# Releasing the control plane

How the Deplo version number moves, and who is allowed to move it. The server agent is a different
thing on a different clock: it has its own runbook in `docs/agents/fleet-rollout.md`.

## The one rule for agents

**Never bump the version on your own initiative.** A finished task is a commit, not a release. No
`chore(release):` commit, no tag, no matter how big the change felt. The bump happens only when the
owner explicitly asks for one.

The reason is not ceremony. A version number that nobody chose is a number that describes nothing,
and several sessions share this checkout: two of them bumping `package.json` in the same hour
produces a merge conflict on the one line where a conflict is worst.

### Moving a published tag costs something - say so once, then do it

The owner sometimes asks for the control plane and the agent to carry the **same** version, which
means re-cutting a number that already has a tag and a release behind it. **Name the cost once,
then do it if that is the ask.** The number is a promise somebody has already read: running
instances poll `releases/latest` for the update banner, images carry the tag, and moving a
published tag rewrites what an operator has already installed. A new number is the cheaper answer,
and the two repos keep their own clocks - but the call is the owner's, not yours.

## The questions before a release

A release request ("cut a release", "a new pre-release of everything") is the go-ahead to tag, not
the answers. Settle these first - from the request or the tree when they are there, with ONE
`AskUserQuestion` round for the rest - and never ask what the owner already said:

1. **Stable or canary, and which number.** A canary is `<next stable>-canary.N`, the base is the
   owner's (below); `minor` vs `patch` follows "Which digit".
2. **Does the agent need a release too?** Look, don't guess:
   `git -C ../deplo-agent log --oneline v<deplo.agent>..origin/main`. Empty means the pinned agent
   is already the newest code: **cut no agent release**, because a new tag over the same binary
   makes every server self-update for nothing. Not empty: the agent ships **first** (its own
   `v*` tag in `DeploCloud/deplo-agent`, wait for its release to publish `checksums.txt`), then the
   pin moves (`chore(agent):` commit), then the panel is tagged - `docker-image.yml` refuses a
   panel whose pin is not published.
3. **Does this panel need the newer agent?** Only then does `deplo.agentMin` move, and every server
   below it becomes **unusable** until it updates (ADR-0037). Name the servers that would be
   (Settings → Deplo → Updates, or the `servers` table) in the question. An agent release must
   never drop what Deplo 0.3.0/0.4.0 rely on (`docs/agents/fleet-rollout.md`).
4. **Is this release an update stop, or does it require one?** (ADR-0041.) `deplo.updateStop`
   makes it a stop; `deplo.requiresStop` names the stop an instance must have passed, and Update
   installs that stop first. The release itself refuses to start, before any migration, on an
   instance that has not passed it. A stable may only require a published stable stop, and every
   patch of a stop is declared a stop too. Since v0.6.0 every release requires that stop or a later
   one: nothing dials a server past it, so `requiresStop` is never emptied (`lib/version.test.ts`).
5. **Does it close a security flaw?** Then `deplo.securityFloor` moves to this release, and every
   instance below it shows a non-dismissable card until it updates. It only ever moves up.
6. **Is there an upgrade step or a bad bug to put on top of the notes?** Usually not. A step the
   admin must take before updating also goes in `deplo.manualUpdate`, one plain sentence naming it:
   Settings → Deplo → Updates shows it above the Update button, and the automatic updates never
   install that release. Leave it out of a release that needs nothing; the next one drops it.
7. **Does the cluster binary need a release too?** Look, don't guess:
   `git -C ../deplo-cluster log --oneline v<deplo.cluster>..origin/main` (with no `deplo.cluster`
   pinned yet, any commit on `main` counts). Empty: cut none. Not empty: it ships **first** (its own
   `v*` tag in `DeploCloud/deplo-cluster`, wait for `checksums.txt`), then `deplo.cluster` moves in
   a `chore(cluster):` commit, then the panel is tagged. A cluster release that needs something
   new from the server agent comes after question 2's agent release, never before it.
8. **Does this panel need the newer cluster binary?** Only then does `deplo.clusterMin` move. Every
   leader below it is refused: Deplo's own machine leads that cluster until the update lands, and a
   cluster led from Deplo's machine has **no leader** for the minute that takes. Name the clusters
   in the question (Settings → Servers, each cluster card's "Leader runs on"). The order and what
   breaks without it: `docs/agents/cluster-rollout.md`.

A release's migrations must leave the previous release working: the installer rolls a failed update
back onto them, so a column goes one release after its last reader (`lib/db/server-agent-pin-migration.test.ts`).

Then run the checks in "How", tag, replace the notes once the image is published, and say what
happens to the fleet: which version the servers will be updated to, or that the pin did not move.

## Which digit

Deplo is in **beta**, so every release is `0.x.y` and there are exactly two buckets.

| Bump              | When                                                                                                              | Example                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **minor** `0.2.0` | The user notices: a new feature, changed behaviour, a DB migration, or a release that needs a newer `deplo-agent` | Preview environments ship       |
| **patch** `0.1.1` | Everything else: a fix, copy, performance, security, an invisible refactor                                        | A dialog stops swallowing Enter |

**No major during the beta.** `1.0.0` is the launch itself, not something you reach by accumulating
minors. The owner's bar for it (9 Sep 2026): every surface that already exists exercised for real,
with no confirmed bug left open against it, targeted at **Q4 2026**. Until that day the number stays
on the `0.x` line however big a release feels.

**A breaking release during the beta is still a minor.** A rename, a dropped setting, a release that
needs a manual step from the operator: on the `0.x` line the number carries none of it, so the step
goes in the release notes and `deplo.manualUpdate` (question 6), and the version does not move
differently for it. Never cut `1.0.0`
because something broke.

After launch the same table holds with a third row: **major** is a release that cannot be applied by
pulling the new image, because it needs a manual step from the operator. Ideally that row stays
empty forever.

## How

Two commands, and the first one is what keeps the number honest:

```bash
bun pm version minor --message "chore(release): Deplo %s"   # or: patch
git push --follow-tags
```

`bun pm version` writes `package.json`, commits only that line, and derives the tag **from the file
it just wrote**. That matters: the drift it makes impossible has already happened once here.
`chore(release): Deplo 1.2.0` bumped the file, the tag and the image while a hand-written constant
in `lib/version.ts` stayed at `1.1.0`, so every fully updated instance announced a phantom update
forever. The constant is now read from `package.json` (`DEPLO_VERSION` in `lib/version.ts`) and the tag is derived
too, so there is exactly one place a version can be wrong, and no script of ours in between.

**Before you tag**, run the same checks CI runs, because a red tag has already published an image:

```bash
bun run lint && bun run test && bunx next typegen && bunx tsc --noEmit
```

`bun run test` needs `DEPLO_DATABASE_URL` **unset** (the suite is pglite in-process) and takes
about ten minutes. `next typegen` before `tsc` is not optional on a clean tree, see AGENTS.md.

### Canary releases

A canary is a pre-release of the NEXT version, for instances that opted in (Settings → Deplo →
Advanced; `deplo update` on the host follows the same switch). The switch moves the panel only:
agents follow the panel's pin. Same rule: only when the owner asks.

```bash
bun pm version 0.3.0-canary.1 --message "chore(release): Deplo %s"
git push --follow-tags
```

**The number is the owner's, Payload-style: `v<next stable>-canary.N`.** The base is the version
the owner names, the one not yet marked Latest on GitHub (Latest is `v0.4.0` while `v0.5.0` is
still a pre-release, so the canaries are `0.5.0-canary.1`, `.2`, ...). `N` starts at 1 and counts
up. Tag and release title are the same string. Never pick a different base on your own.

Anything after a `-` makes it one. `docker-image.yml` then pushes only `:0.3.0-canary.1` (never
`:latest`) and marks the GitHub Release a pre-release, so `releases/latest`, the installer and every
stable instance ignore it. Canaries sort below their release (`0.3.0-canary.9` < `0.3.0`), so the
stable `0.3.0` is offered to canary instances as an update too.

## What the tag sets off

1. `docker-image.yml` builds and pushes `ghcr.io/deplocloud/deplo:latest` and `:X.Y.Z`.
2. **Then** it creates the GitHub Release with generated notes. That order is deliberate
   (`bc600ac`): the release is published last so a release page always has an image behind it.
   `v1.1.0` once had one without, and `install.sh` on that version pulled a tag that never existed.
3. `panel-bundle.yml` builds the panel on Node 24 and attaches `deplo-panel-X.Y.Z-linux-x64.tar.zst`
   (with its `.sha256`) to that release once it exists: the panel this server runs, see below.
4. `ci.yml` does **not** run on the tag: it already tested that commit on `main`, and the build
   refuses a tag on a commit that is not on `main`. Its result is **not** a gate on the build: a red
   on `main` tells you to pull the release, rather than letting one flaky test hold it hostage.
5. Every running instance sees it within the hour: `getUpdateInfo` (`lib/data/updates.ts`) polls
   `releases/latest`, the dashboard banner offers the update, and `deplo_update_available` fires
   once per version.

## Putting a release live on this server

The panel on this server is `deplo-panel.service` (`next start` in `/root/projects/deplo-live-current`).
It is never built here any more: once the release shows the bundle, one command puts it live.

```bash
scripts/live-from-ci.sh v0.8.4-canary.4               # download, check, switch, restart
scripts/live-from-ci.sh v0.8.4-canary.4 --no-switch   # lay it out only
```

It verifies the checksum, refuses a bundle built on another Node major or whose native modules do
not load, copies `/root/projects/deplo/.env`, lays out `deplo-live-main-<sha8>-<UTC stamp>` (the name
`deplo-main-host-cleanup` prunes), refuses while a deploy is queued or building, then switches the
symlink and restarts. Migrations run at boot as before (`instrumentation.ts`). If `/login` does not
answer within two minutes it switches back on its own; otherwise it prints the one command that does:
`ln -sfn <previous dir> /root/projects/deplo-live-current && systemctl restart deplo-panel`.
A tag cut before the workflow existed has no bundle: `gh workflow run panel-bundle.yml -f tag=<tag>`.

## The release notes

The workflow publishes GitHub's **generated** notes, which are a dump of every merged PR title.
**Replace them**, so every release page reads the same way, and the one command that writes the
body is:

```bash
node --import tsx scripts/release-notes.mts v0.5.0 > /tmp/notes.md
gh release edit v0.5.0 --title v0.5.0 --notes-file /tmp/notes.md
```

That edit is also what announces the release on Discord (`#production`, `#canary`): `discord-release.yml`
fires when the generated notes are replaced. Forgot it, or it failed:
`gh workflow run discord-release.yml -f tag=v0.5.0`.

The title is the bare tag, never a sentence. The body is a linked heading, an optional note, then
the sections **in this order**, each one skipped when it is empty:

| Section         | From                       |
| --------------- | -------------------------- |
| 🚀 Features     | `feat:`                    |
| 💅 Interface    | `ui:`                      |
| 🐛 Bug Fixes    | `fix:`                     |
| ⚡ Performance  | `perf:`                    |
| 🤝 Contributors | the handles credited above |

**Everything else stays out** - `chore`, `docs`, `test`, `ci`, `build`, `refactor`, `revert`,
`style`. Whoever opens a release page is asking what changed for them, and a release whose notes
are mostly internal is one they stop reading. The generator prints what it left out on stderr:
**read that list**, because a commit whose subject is not conventional is invisible to it and may
be the best thing in the release (`v0.1.4` shipped arm64 images that way).

**Credit goes inline only when the commit came through a pull request** (`, by @handle in [#57]`);
every other author still lands in Contributors, and the owner and the bots never do.

**Highlights cover every change a user notices**, cumulative since the last **stable**: a
`### ✨ Highlights` list, one line each led by a bold label, the sections folded below it in
`<details><summary><b>All N changes</b>, by type</summary>`, Contributors outside (`v0.5.0`, `v0.8.0`).
The `>` ⚠️ block is only for an upgrade step or a bad bug, one short paragraph. Walk every Features
and Bug Fixes line before publishing: `v0.8.0` first went out with only its last canaries' summary.

## Three things that are not this

- **The server agent** (`DeploCloud/deplo-agent`) versions on its own clock, in its own repo. It is
  on the **0.x line too** since 24 Aug 2026, when its 1.x numbering was reset alongside the control
  plane. The same two buckets apply.
- **Each panel version pins its agent** ([ADR-0037](../adr/0037-a-panel-pins-its-agent.md)):
  `"deplo": { "agent", "agentMin" }` in `package.json`, moved in its own `chore(agent):` commit.
  `agent` is what every server gets; `agentMin` is the oldest this panel still talks to, and a
  server below it is unusable until it updates, so raise it only when the panel really needs the
  newer agent. Ship the agent **first**: `docker-image.yml` refuses to publish a panel whose pin has
  no `checksums.txt` on GitHub. A canary panel may pin an agent canary; a stable panel pins a
  stable agent. The same block carries `updateStop` / `requiresStop` (question 4), one flat line
  each, because the install script reads them with `sed`.
- **The cluster binary** (`DeploCloud/deplo-cluster`) is a third thing on its own clock, pinned as
  `deplo.cluster` / `deplo.clusterMin` beside the agent. Empty until its first release; the tag
  workflow skips an unset pin and refuses a set one with no `checksums.txt`.
- **The fleet only ever moves forward.** Nothing installs an agent older than the one a server
  runs. `docs/agents/fleet-rollout.md` §10 has the rollback options.
- **The Beta badge** in Settings → Deplo is derived from the version starting with `0.`. Nothing
  turns it off; shipping `1.0.0` does.
