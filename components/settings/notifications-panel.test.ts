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

const channel = (kind: NotificationChannel): NotificationChannelInstance => ({
  id: kind,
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
            }),
          ),
        ),
      ),
    ),
  );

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
