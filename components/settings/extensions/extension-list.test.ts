import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  InstalledExtension,
  StagedPackage,
} from "@/lib/data/extension-packages";
import type { ExtensionSetting } from "@/lib/data/extension-settings";
import {
  ExtensionRow,
  ExtensionsView,
  type ListState,
  type UploadState,
} from "./extension-list";
import { InstallDetails } from "./install-dialog";
import { UpdateDetails } from "./update-dialog";
import { missingSettings, settingChanges } from "./settings-fields";
import { ApprovedAddresses } from "./settings-dialog";
import { UninstallDataChoice } from "./uninstall-choice";

const noop = () => {};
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
  dataBytes: null,
  settings: [],
  webhooks: [],
  approvedDestinations: null,
};

const text = (list: ListState, upload: UploadState = { kind: "idle" }) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(ExtensionsView, {
          list,
          upload,
          onUpload: noop,
          onRetry: noop,
          onUninstall: noop,
          onSettings: noop,
          onResume: async () => ({ ok: true as const }),
          onDismiss: noop,
        }),
      ),
    ),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("no extension shows the empty state with the upload action", () => {
  const out = text({ kind: "ready", extensions: [] });
  assert.match(out, /No extensions installed/);
  assert.match(out, /Upload extension/);
  assert.doesNotMatch(out, /Installed extensions/);
});

test("an installed extension shows its name, version, author and badges", () => {
  const out = text({
    kind: "ready",
    extensions: [
      uptime,
      {
        ...uptime,
        id: "ext_2",
        name: "Ledger",
        verified: true,
        status: "incompatible",
        problem: { needs: "max", version: "0.9.0" },
        worker: {
          state: "running",
          lastError: null,
          lastErrorAt: null,
          pausedUntil: null,
        },
      },
    ],
  });
  assert.match(out, /Installed extensions/);
  assert.match(out, /Uptime .*Unverified/);
  assert.match(out, /1\.0\.0 by Acme Labs/);
  assert.match(out, /Ledger .*Incompatible/);
  assert.match(out, /cannot run it It works up to \S+ 0\.9\.0\..*uninstall it/);
  assert.doesNotMatch(out, /Running/, "nothing of it runs");
  assert.equal(out.match(/Unverified/g)?.length, 1);
});

test("an extension with code on the server shows its state, last error and the way back", () => {
  const at = new Date(Date.now() - 3 * 60_000).toISOString();
  const until = new Date(Date.now() + 5 * 60_000 + 30_000).toISOString();
  const row = (worker: InstalledExtension["worker"]) =>
    text({ kind: "ready", extensions: [{ ...uptime, worker }] });
  const base = { lastError: null, lastErrorAt: null, pausedUntil: null };

  const running = row({ ...base, state: "running" });
  assert.match(running, /Uptime .*Running/);
  assert.doesNotMatch(running, /Turn back on|failed/);

  const error = { lastError: "Error: boom", lastErrorAt: at };
  const failed = row({ ...base, ...error, state: "error" });
  assert.match(failed, /Uptime .*Error/);
  assert.match(failed, /Its last run failed 3 minutes ago Error: boom/);
  assert.doesNotMatch(failed, /Turn back on/);

  const paused = row({ ...error, state: "paused", pausedUntil: until });
  assert.match(paused, /Uptime .*Paused/);
  assert.match(paused, /Paused after repeated errors Error: boom/);
  assert.match(paused, /It tries again on its own in 5 minutes\./);
  assert.match(paused, /Turn back on/);

  assert.doesNotMatch(
    text({ kind: "ready", extensions: [uptime] }),
    /Running|Paused/,
  );
});

test("the hosting profile's extension says it is part of it, and offers only its settings", () => {
  const html = (over: Partial<InstalledExtension>) =>
    renderToStaticMarkup(
      withIntl(
        createElement(
          TooltipProvider,
          null,
          createElement(ExtensionsView, {
            list: {
              kind: "ready",
              extensions: [
                {
                  ...uptime,
                  name: "Hosting",
                  verified: true,
                  origin: "profile",
                  signedBy: "production",
                  ...over,
                },
              ],
            },
            upload: { kind: "idle" },
            onUpload: noop,
            onRetry: noop,
            onUninstall: noop,
            onSettings: noop,
            onResume: async () => ({ ok: true as const }),
            onDismiss: noop,
          }),
        ),
      ),
    );
  const plain = html({});
  assert.match(plain, /Part of this hosting /);
  assert.doesNotMatch(plain, /Development key|Unverified/);
  assert.doesNotMatch(plain, /Actions for Hosting/, "no menu, so no Uninstall");
  assert.doesNotMatch(plain, /Settings/, "nothing to set");

  const lab = html({
    signedBy: "development",
    webhooks: [
      {
        id: "billing",
        label: "Billing",
        url: "https://acme.com/x",
        sync: true,
        public: true,
      },
    ],
  });
  assert.match(lab, /Development key/);
  assert.match(lab, /Settings/);

  assert.match(html({ origin: "upload", signedBy: null }), /Actions for/);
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

const flat = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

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
    /What asks for more: • Calls the address set in “Report target” • Mute alerts Until you update, 1\.0\.0 stays installed and keeps running/,
  );
  assert.match(
    more,
    /What it adds Show details Calls the address set in “Report target” .* Function “uptime\.mute” view · app: appId New field “note” in “probes”/,
  );
  assert.match(
    more,
    /What it changes Mute alerts Was “Mute” Before: One app, database or project · Given to Owner Now: Whole team · Given to Owner ext\.uptime\.mute May keep up to 100 MB of data, was 25 MB storage\.quotaMb What it removes Deletes apps/,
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

test("a person who may only change the settings gets that button and no menu", () => {
  const row = (props: object) =>
    renderToStaticMarkup(
      withIntl(
        createElement(
          TooltipProvider,
          null,
          createElement(ExtensionRow, { extension: uptime, ...props }),
        ),
      ),
    );
  const person = row({ onSettings: noop });
  assert.match(person, /aria-label="Uptime settings"/);
  assert.doesNotMatch(person, /Actions for/);
  assert.doesNotMatch(
    row({ onSettings: noop, onUninstall: noop }),
    /aria-label="Uptime settings"/,
  );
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
