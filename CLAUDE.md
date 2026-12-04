@AGENTS.md

`AGENTS.md` (imported above) is the whole brief: architecture, the agent boundary, layout,
API, data/security, UI conventions, vocabulary, working rules. This file only adds what is
not in it. **Don't restate AGENTS.md here** - a rule written twice drifts in one place.

## Core mission (north star)

**Deplo gives a developer the cloud experience on a machine of their own choosing: push, and it is
live, with the platform doing the operations.** The user must NEVER be required to know Docker, SSH,
TCP/IP, DNS or YAML to get full value out of it, and the product is never described in that jargon
either - the audience is people who deploy on cloud platforms today, not operators. Every feature
names its audience - **non-expert** (default-on, zero config) or **expert** (advanced mode, opt-in,
never on the first-run path) - assumes a TEAM with different Capabilities rather than one operator
who owns the box, and could be offered as a managed service without a fork. Favour
derived/live/automatic over manual.

`AGENTS.md` → "Core mission" has the full statement, including the distribution model it is built
for and the six conflicts that are worth flagging (in three lines, before the code, then you build
it anyway) and the reason for each.

## Agent skills

- **Internal docs are private**: every `docs/...` path and `CONTEXT.md` below lives in
  `DeploCloud/adr`, cloned at `/root/projects/deplo-adr` (`git pull` first).
- **Issues and PRDs**: GitHub Issues in `DeploCloud/deplo`, driven with the `gh` CLI, including
  the `wayfinder:*` map/ticket flow. See `docs/agents/issue-tracker.md`.
- **Labels**: the repo has GitHub's defaults plus `wayfinder:*` and `dependencies`. There is no
  `needs-triage` / `ready-for-agent` label - inventing one in `gh issue create --label` fails the
  command. See `docs/agents/triage-labels.md`.
- **Domain docs**: single-context - one `CONTEXT.md` (glossary) + `docs/adr/` in `DeploCloud/adr`.
  See `docs/agents/domain.md`.
- **Shipping**: `docs/agents/releasing.md` (control plane, never bump on your own initiative; its
  "The questions before a release" comes before any tag) and
  `docs/agents/fleet-rollout.md` (the `deplo-agent` fleet, forward-only) and
  `docs/agents/cluster-rollout.md` (the `deplo-cluster` binary).
