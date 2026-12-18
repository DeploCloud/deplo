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
});
