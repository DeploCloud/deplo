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
import {
  ExtensionsView,
  type ListState,
  type UploadState,
} from "./extension-list";
import { InstallDetails } from "./install-dialog";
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
  installedAt: "2026-12-18T10:00:00.000Z",
  worker: null,
  dataBytes: null,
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
      },
    ],
  });
  assert.match(out, /Installed extensions/);
  assert.match(out, /Uptime .*Unverified/);
  assert.match(out, /1\.0\.0 by Acme Labs/);
  assert.match(out, /Ledger .*Incompatible/);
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

test("the install confirm lists the manifest's exact permission names", () => {
  const staged: StagedPackage = {
    ...uptime,
    stagedId: "stg_1",
    permissions: ["apps.list", "net.fetch: status.example.com"],
    userPermissions: [],
  };
  const out = renderToStaticMarkup(
    withIntl(createElement(InstallDetails, { staged })),
  );
  assert.match(out, /Unverified package/);
  assert.match(out, />apps\.list</);
  assert.match(out, />net\.fetch: status\.example\.com</);
  const none = renderToStaticMarkup(
    withIntl(
      createElement(InstallDetails, {
        staged: { ...staged, verified: true, permissions: [] },
      }),
    ),
  );
  assert.match(none, /It asks for no permissions/);
  assert.doesNotMatch(none, /Unverified/);
  assert.doesNotMatch(none, /Who can use its functions/);
});

test("the install confirm shows each function permission with its reach and role defaults", () => {
  const staged: StagedPackage = {
    ...uptime,
    stagedId: "stg_1",
    permissions: [],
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
