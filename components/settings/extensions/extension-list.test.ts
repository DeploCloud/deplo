import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  InstalledExtension,
  StagedPackage,
} from "@/lib/data/extensions/packages";
import type { ExtensionSetting } from "@/lib/data/extensions/settings";
import {
  ExtensionRows,
  ExtensionsView,
  type ListState,
  type UploadState,
} from "./extension-list";
import { InstallDetails } from "./install-dialog";
import { UpdateDetails } from "./update-dialog";
import { missingSettings, settingChanges } from "./settings-fields";
import { Overview } from "./extension-detail";
import { ApprovedAddresses } from "./extension-settings";
import { UninstallDataChoice } from "./uninstall-choice";
import { WorkerNotice } from "./worker-notice";

const noop = () => {};
// A link reads the team from the address.
const inTeam = (node: ReactNode) =>
  withIntl(
    createElement(
      PathnameContext.Provider,
      { value: "/acme/settings/extensions" },
      createElement(TooltipProvider, null, node),
    ),
  );
const uptime: InstalledExtension = {
  id: "ext_1",
  slug: "uptime",
  name: "Uptime",
  version: "1.0.0",
  description: "Checks that apps answer.",
  author: { name: "Acme Labs", url: null },
  verified: false,
  status: "active",
  problem: null,
  installedAt: "2026-12-18T10:00:00.000Z",
  origin: "upload",
  signedBy: null,
  worker: null,
  iconUrl: null,
  pages: [],
  slots: [],
  schedules: [],
  permissions: [],
  dataBytes: null,
  quotaMb: null,
  settings: [],
  webhooks: [],
  approvedDestinations: null,
};

const markup = (list: ListState, upload: UploadState = { kind: "idle" }) =>
  renderToStaticMarkup(
    inTeam(
      createElement(ExtensionsView, {
        list,
        upload,
        onUpload: noop,
        onRetry: noop,
        onResume: async () => ({ ok: true as const }),
        onDismiss: noop,
      }),
    ),
  );

const flat = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const text = (...args: Parameters<typeof markup>) => flat(markup(...args));

test("no extension shows the empty state, and Upload once in the header", () => {
  const out = markup({ kind: "ready", extensions: [] });
  assert.match(out, /No extensions installed/);
  assert.equal(out.match(/<button/g)?.length, 1);
});

const running = {
  state: "running" as const,
  lastError: null,
  lastErrorAt: null,
  pausedUntil: null,
};

test("a row says what it is, who made it and how it is doing, and leads to its page", () => {
  const list: ListState = {
    kind: "ready",
    extensions: [
      { ...uptime, worker: running },
      {
        ...uptime,
        id: "ext_2",
        name: "Ledger",
        verified: true,
        status: "incompatible",
        worker: running,
      },
      {
        ...uptime,
        id: "ext_3",
        name: "Hosting",
        verified: true,
        origin: "profile",
        signedBy: "development",
      },
    ],
  };
  const out = text(list);
  assert.match(out, /Uptime 1\.0\.0 · Acme Labs · Unverified Running/);
  assert.match(out, /Ledger 1\.0\.0 · Acme Labs Incompatible/);
  assert.match(out, /Acme Labs · Part of this hosting \S+ · Development key/);
  assert.equal(out.match(/Running/g)?.length, 1, "Ledger's code is off");
  assert.match(markup(list), /href="\/acme\/settings\/extensions\/uptime"/);
});

test("only a paused extension puts a strip in the list, with the way back", () => {
  const at = new Date(Date.now() - 3 * 60_000).toISOString();
  const until = new Date(Date.now() + 5 * 60_000 + 30_000).toISOString();
  const failed = { ...running, lastError: "Error: boom", lastErrorAt: at };
  const row = (worker: InstalledExtension["worker"]) =>
    text({ kind: "ready", extensions: [{ ...uptime, worker }] });
  assert.doesNotMatch(row({ ...failed, state: "error" }), /last run|boom/);
  const paused = row({ ...failed, state: "paused", pausedUntil: until });
  assert.match(paused, /Paused after repeated errors/);
  assert.match(paused, /It tries again on its own in 5 minutes\./);
  assert.match(paused, /Turn back on/);
  assert.doesNotMatch(paused, /boom/, "its page says what went wrong");
});

test("a page says what went wrong in its last run", () => {
  const at = new Date(Date.now() - 3 * 60_000).toISOString();
  const out = flat(
    renderToStaticMarkup(
      withIntl(
        createElement(WorkerNotice, {
          name: "Uptime",
          worker: {
            ...running,
            state: "error",
            lastError: "Error: boom",
            lastErrorAt: at,
          },
        }),
      ),
    ),
  );
  assert.match(out, /Its last run failed 3 minutes ago Error: boom/);
  assert.doesNotMatch(out, /Turn back on/);
});

test("the overview says where it shows, what it can do, its settings and its data", () => {
  const show = (over: Partial<InstalledExtension>) =>
    flat(
      renderToStaticMarkup(
        withIntl(
          createElement(Overview, {
            extension: { ...uptime, ...over },
            onEdit: noop,
          }),
        ),
      ),
    );
  const full = show({
    pages: [
      { title: "Uptime", area: "team" },
      { title: "Plans", area: "instance" },
    ],
    slots: ["app.sidebar", "server.line"],
    schedules: ["* * * * *"],
    permissions: ["apps.list", "net.fetch: hooks.slack.com"],
    settings: [
      setting({ set: true }),
      setting({ name: "note", type: "string", label: "Note" }),
    ],
    quotaMb: 25,
    dataBytes: 1024 * 1024,
  });
  assert.match(full, /&quot;Uptime&quot; in the team menu/);
  assert.match(full, /&quot;Plans&quot; in Settings, under System/);
  assert.match(full, /A row on each App(&#x27;|')s page/);
  assert.match(full, /A line on each server(&#x27;|')s card/);
  assert.match(full, /Works on its own · Every minute/);
  assert.match(full, /Reads your apps .*Calls hooks\.slack\.com/);
  assert.match(full, /API token •+ Note Not set/);
  assert.match(full, /Space used 1 MiB of 25 MiB/);
  const bare = show({});
  assert.match(bare, /It adds nothing to the panel/);
  assert.match(bare, /It asks for no permissions/);
  assert.match(bare, /It keeps no data of its own/);
});

test("a failed load says so and offers to try again", () => {
  const out = text({ kind: "error", message: "Not allowed" });
  assert.match(out, /Extensions could not be loaded/);
  assert.match(out, /Not allowed/);
  assert.match(out, /Try again/);
});

test("an upload shows its progress, then that it is being checked", () => {
  const list: ListState = { kind: "ready", extensions: [] };
  const at = (progress: number) =>
    text(list, { kind: "uploading", file: "uptime.depx", progress });
  assert.match(at(40), /Uploading uptime\.depx 40%/);
  assert.match(at(100), /Checking uptime\.depx/);
});

test("a refused upload names the check that failed", () => {
  const failed = (
    failure: Extract<UploadState, { kind: "failed" }>["failure"],
  ) =>
    text(
      { kind: "ready", extensions: [] },
      { kind: "failed", file: "uptime.depx", failure },
    );
  const sig = failed({
    check: "signature",
    conflict: false,
    message: "signature.sig does not match the marketplace key",
  });
  assert.match(sig, /Signature check failed/);
  assert.match(sig, /does not match the marketplace key/);
  assert.match(sig, /Choose another file/);
  assert.match(
    failed({
      check: "manifest",
      conflict: true,
      message: "Uptime is already installed",
    }),
    /Already installed/,
  );
  assert.match(
    failed({ check: null, conflict: false, message: "Forbidden" }),
    /Upload failed/,
  );
});

test("the install confirm speaks plain sentences, sensitive first, with the exact names under details", () => {
  const staged: StagedPackage = {
    ...uptime,
    stagedId: "stg_1",
    permissions: [
      "apps.list",
      "apps.read",
      "apps.delete",
      "net.fetch: status.example.com",
    ],
    userPermissions: [],
    settingLabels: {},
    update: null,
  };
  const out = flat(
    renderToStaticMarkup(withIntl(createElement(InstallDetails, { staged }))),
  );
  assert.match(out, /Unverified package/);
  assert.match(
    out,
    /What it can do Show details Deletes apps Sensitive apps\.delete Reads your apps apps\.list, apps\.read/,
  );
  assert.match(
    out,
    /Where it connects Calls status\.example\.com net\.fetch: status\.example\.com/,
  );
  const none = flat(
    renderToStaticMarkup(
      withIntl(
        createElement(InstallDetails, {
          staged: { ...staged, verified: true, permissions: [] },
        }),
      ),
    ),
  );
  assert.match(none, /It asks for no permissions/);
  assert.match(none, /It connects to nothing outside Deplo/);
  assert.doesNotMatch(none, /Unverified/);
  assert.doesNotMatch(none, /Who can use its functions/);
});

test("the update confirm shows both versions, what it adds and removes, and stops when it asks for more", () => {
  const empty = {
    permissions: [],
    userPermissions: [],
    functions: [],
    schedules: [],
    pages: [],
    webhooks: [],
    approvedDestinations: [],
    db: [],
  };
  const staged = (asksMore: boolean): StagedPackage => ({
    ...uptime,
    version: "1.1.0",
    verified: true,
    stagedId: "stg_2",
    permissions: [],
    userPermissions: [],
    settingLabels: { target: "Report target" },
    update: {
      installationId: "ext_1",
      fromVersion: "1.0.0",
      diff: {
        asksMore,
        asksMoreFor: asksMore ? ["ext.uptime.mute"] : [],
        added: asksMore
          ? {
              ...empty,
              permissions: ["net.fetch.configurable: target"],
              functions: [
                {
                  name: "uptime.mute",
                  permission: "view",
                  resource: "app: appId",
                },
              ],
              db: [{ kind: "column", table: "probes", column: "note" }],
            }
          : empty,
        removed: asksMore ? { ...empty, permissions: ["apps.delete"] } : empty,
        changed: asksMore
          ? [
              {
                before: {
                  name: "ext.uptime.mute",
                  label: "Mute",
                  reach: "resource",
                  roles: ["owner"],
                },
                after: {
                  name: "ext.uptime.mute",
                  label: "Mute alerts",
                  reach: "team",
                  roles: ["owner"],
                },
              },
            ]
          : [],
        quotaMb: asksMore ? { before: 25, after: 100 } : null,
      },
    },
  });
  const more = flat(
    renderToStaticMarkup(
      withIntl(createElement(UpdateDetails, { staged: staged(true) })),
    ),
  );
  assert.match(more, /It asks for more than before/);
  assert.match(
    more,
    /What asks for more: • Calls the address set in &quot;Report target&quot; • Mute alerts Until you update, 1\.0\.0 stays installed and keeps running/,
  );
  assert.match(
    more,
    /What it adds Show details Calls the address set in &quot;Report target&quot; .* Function &quot;uptime\.mute&quot; view · app: appId New field &quot;note&quot; in &quot;probes&quot;/,
  );
  assert.match(
    more,
    /What it changes Mute alerts Was &quot;Mute&quot; Before: One app, database or project · Given to Owner Now: Whole team · Given to Owner ext\.uptime\.mute May keep up to 100 MB of data, was 25 MB storage\.quotaMb What it removes Deletes apps/,
  );
  const same = flat(
    renderToStaticMarkup(
      withIntl(createElement(UpdateDetails, { staged: staged(false) })),
    ),
  );
  assert.match(same, /It asks for nothing new/);
  assert.match(
    same,
    /only its code changes\. Until you update, 1\.0\.0 stays installed/,
  );
  assert.doesNotMatch(same, /What it adds|What it changes|What it removes/);
  assert.doesNotMatch(same, /needs its settings/);
  const setting = (label: string, required: boolean, set: boolean) => ({
    name: label,
    type: "secret" as const,
    label,
    required,
    destination: false,
    set,
    value: null,
    allowPrivate: false,
  });
  const asking = flat(
    renderToStaticMarkup(
      withIntl(
        createElement(UpdateDetails, {
          staged: {
            ...staged(false),
            settings: [
              setting("Slack webhook", true, false),
              setting("API key", true, true),
              setting("Note", false, false),
            ],
          },
        }),
      ),
    ),
  );
  assert.match(
    asking,
    /It needs its settings After the update, fill in Slack webhook in its settings\. Until then it may not work\./,
  );
  assert.doesNotMatch(asking, /It asks for nothing new/);
});

test("the install confirm shows each function permission with its reach and role defaults", () => {
  const staged: StagedPackage = {
    ...uptime,
    stagedId: "stg_1",
    permissions: [],
    settingLabels: {},
    update: null,
    userPermissions: [
      {
        name: "ext.uptime.add_check",
        label: "Add a check to an app",
        reach: "resource",
        roles: ["owner", "member"],
      },
      {
        name: "ext.uptime.manage_slack",
        label: "Choose the Slack channel",
        reach: "team",
        roles: [],
      },
      {
        name: "ext.uptime.clean",
        label: "Clean every server",
        reach: "instance",
        roles: [],
      },
    ],
  };
  const out = renderToStaticMarkup(
    withIntl(createElement(InstallDetails, { staged })),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  assert.match(out, /Who can use its functions/);
  assert.match(
    out,
    /Add a check to an app One app, database or project · Given to Owner, Member/,
  );
  assert.match(out, /Choose the Slack channel Whole team · Given to no role/);
  assert.match(out, /Clean every server Whole instance · Instance admins only/);
});

test("uninstall offers to keep the data, selected, or delete it, with its size", () => {
  const html = (deleteData: boolean) =>
    renderToStaticMarkup(
      withIntl(
        createElement(UninstallDataChoice, {
          name: "Uptime",
          bytes: 48 * 1024,
          deleteData,
          onChange: noop,
        }),
      ),
    );
  const checked = (out: string) =>
    [...out.matchAll(/aria-checked="(true|false)"/g)].map((m) => m[1]);
  const keep = html(false);
  assert.match(keep, /Keep the extension&#x27;s data/);
  assert.match(keep, /Delete the extension&#x27;s data/);
  assert.match(keep, /48 KiB stays, so installing Uptime again finds it/);
  assert.deepEqual(checked(keep), ["true", "false"]);
  assert.deepEqual(checked(html(true)), ["false", "true"]);
});

const setting = (over: Partial<ExtensionSetting>): ExtensionSetting => ({
  name: "token",
  type: "secret",
  label: "API token",
  required: true,
  destination: false,
  set: false,
  value: null,
  allowPrivate: false,
  ...over,
});

test("a card says which required setting is missing, and nothing once it is filled in", () => {
  const card = (s: ExtensionSetting) =>
    text({ kind: "ready", extensions: [{ ...uptime, settings: [s] }] });
  assert.match(card(setting({})), /waiting for its settings.*API token/);
  assert.doesNotMatch(card(setting({ set: true })), /waiting/);
  assert.doesNotMatch(card(setting({ required: false })), /waiting/);
});

test("a save sends only what changed, and a saved secret is kept until removed", () => {
  const token = setting({ required: false, set: true });
  const target = setting({
    name: "target",
    type: "url",
    destination: true,
    set: true,
    value: "https://a.example",
  });
  const all = [token, target];
  assert.deepEqual(settingChanges(all, {}), []);
  assert.deepEqual(
    settingChanges(all, {
      token: { value: null },
      target: { allowPrivate: true },
    }),
    [
      { name: "token", value: "", allowPrivate: false },
      { name: "target", value: "https://a.example", allowPrivate: true },
    ],
  );
  assert.deepEqual(missingSettings(all, { target: { value: " " } }), [target]);
  assert.deepEqual(missingSettings([setting({ set: true })]), []);
});

test("a person who may only change its settings finds the row and nothing to act on", () => {
  const out = renderToStaticMarkup(
    inTeam(createElement(ExtensionRows, { extensions: [uptime] })),
  );
  assert.match(out, /aria-label="Open Uptime"/);
  assert.doesNotMatch(out, /<button/);
});

test("an extension that contacts approved addresses lists them, and says where they are added while it has none", () => {
  const show = (addresses: { origin: string; private: boolean }[]) =>
    renderToStaticMarkup(
      withIntl(
        createElement(
          TooltipProvider,
          null,
          createElement(ApprovedAddresses, { name: "Hosting", addresses }),
        ),
      ),
    );
  const none = show([]);
  assert.match(none, /Addresses Hosting can contact/);
  assert.match(none, /None yet\. You add them on the pages of Hosting\./);
  const some = show([{ origin: "https://billing.example.com", private: true }]);
  assert.match(some, /https:\/\/billing\.example\.com/);
  assert.match(some, /Private address/);
  assert.doesNotMatch(some, /None yet/);
});
