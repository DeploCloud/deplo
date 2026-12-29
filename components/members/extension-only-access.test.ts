import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { MemberDetailTabs } from "@/app/(dashboard)/[team]/settings/members/[id]/member-detail-tabs";
import { SaveBarProvider } from "@/components/shared/save-bar/save-bar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";

type Props = ComponentProps<typeof MemberDetailTabs>;

const permission = (name: string, reach: "resource" | "team") => ({
  name,
  label: name,
  reach,
});

/** The member page of someone whose role gives only `extensionPermissions`, on the whole team or on one app. */
function drawn(extensionPermissions: string[], scoped = false): string {
  const role = {
    id: "role_1",
    name: "Desk",
    capabilities: ["view"],
    extensionPermissions,
    scope: scoped
      ? { projectIds: [], environmentIds: [], folderIds: [], appIds: ["prj_1"] }
      : null,
  };
  const props = {
    activity: null,
    member: { userId: "u_1", username: "ann", name: "Ann", role: "viewer" },
    access: {
      roleId: role.id,
      granular: false,
      nodes: [],
      baseCapabilities: ["view"],
      extensionPermissions,
    },
    roles: [role],
    tree: [
      {
        id: "team_1",
        name: "Acme",
        avatarUrl: null,
        projects: [],
        folders: [],
        looseApps: [{ id: "prj_1", name: "Shop", logo: null }],
      },
    ],
    extensions: [
      {
        slug: "up",
        name: "Uptime",
        iconUrl: null,
        permissions: [
          permission("ext.up.read", "team"),
          permission("ext.up.check", "resource"),
        ],
      },
    ],
    canAssignOwner: true,
    isSelf: false,
    canManageAccount: false,
    viewerIsPrimaryOwner: false,
    viewerTwoFactorEnabled: false,
  } as unknown as Props;
  const html = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as AppRouterInstance },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/settings/members/u_1" },
        createElement(
          SearchParamsContext.Provider,
          { value: new URLSearchParams() },
          withIntl(
            createElement(
              TooltipProvider,
              null,
              createElement(
                SaveBarProvider,
                null,
                createElement(MemberDetailTabs, props),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  return html.replace(/<[^>]+>/g, " ").slice(0, 600);
}

const PICK = /Pick at least one permission|only work on a whole team/;

test("a member who holds only an extension's permission can be saved", () => {
  assert.match(drawn([]), PICK);
  assert.doesNotMatch(drawn(["ext.up.read"]), PICK);
  // On part of the team the save writes no grant for it, so it stays refused.
  assert.match(drawn(["ext.up.check"], true), PICK);
});
