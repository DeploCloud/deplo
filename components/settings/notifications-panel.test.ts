import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import {
  ALL_CHANNELS,
  type NotificationChannel,
  type NotificationChannelInstance,
} from "@/lib/types/notification";
import { NotificationsPanel } from "./notifications-panel";

const channel = (
  kind: NotificationChannel,
  at: number,
): NotificationChannelInstance => ({
  id: `${kind}${at}`,
  kind,
  name: "",
  enabled: true,
  url: "https://example.com",
  target: "",
  emailFrom: "",
  emailProvider: "resend",
  smtpHost: "",
  smtpPort: 587,
  smtpUser: "",
  secretSet: false,
  secret2Set: false,
  alerts: [],
});

const drawn = (kinds: readonly NotificationChannel[], canManage = true) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as AppRouterInstance },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/settings/notifications" },
        withIntl(
          createElement(
            TooltipProvider,
            null,
            createElement(NotificationsPanel, {
              initial: kinds.map(channel),
              vapidPublicKey: "",
              canManage,
              team: { id: "team_a", name: "Acme", slug: "a", avatarUrl: null },
            }),
          ),
        ),
      ),
    ),
  );

test("Add channel opens a menu, only for who can manage channels", () => {
  const button = /<button[^>]*aria-haspopup="menu"[^>]*>.*?Add channel/;
  assert.match(drawn([]), button);
  assert.match(drawn(["discord"]), button);
  assert.doesNotMatch(drawn(["discord"], false), /Add channel/);
});

test("beside a channel, the page offers only the kinds not added yet", () => {
  const more = drawn(["discord"]).split("More channels")[1];
  assert.match(more, /Telegram/);
  assert.match(more, /Microsoft Teams/);
  assert.doesNotMatch(more, /Discord/);
});

test("nothing is offered with every kind added, none added, or no permission", () => {
  assert.doesNotMatch(drawn(ALL_CHANNELS), /More channels/);
  assert.doesNotMatch(drawn([]), /More channels/);
  assert.doesNotMatch(drawn(["discord"], false), /More channels/);
});

test("a push channel comes with a switch for this device alone, once", () => {
  const rows = (kinds: NotificationChannel[]) =>
    drawn(kinds).split(">Notifications on this device<").length - 1;
  assert.equal(rows(["discord"]), 0);
  assert.equal(rows(["discord", "push"]), 1);
  assert.equal(rows(["push", "push"]), 1);
});
