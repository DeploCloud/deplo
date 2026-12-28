import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { ALERT_CATEGORIES, DEFAULT_ALERTS } from "@/lib/alerts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import {
  ALL_ALERTS,
  type AlertKey,
  type NotificationChannel,
  type NotificationChannelInstance,
} from "@/lib/types/notification";
import { AlertPicker } from "./alert-picker";
import {
  ChannelRow,
  nextChannelName,
  suggestedKinds,
} from "./notification-channels";
import { NotificationIllustration } from "./notification-illustration";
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

const of = (...kinds: NotificationChannel[]) => kinds.map(channel);

test("three kinds are suggested up to one channel, then one fewer for each, none from four", () => {
  assert.deepEqual(suggestedKinds([]), ["discord", "email", "push"]);
  assert.deepEqual(suggestedKinds(of("discord")), ["email", "push", "slack"]);
  assert.deepEqual(suggestedKinds(of("discord", "discord")), ["email", "push"]);
  assert.deepEqual(suggestedKinds(of("discord", "discord", "email")), ["push"]);
  assert.deepEqual(suggestedKinds(of("slack", "slack", "slack", "slack")), []);
});

test("the page suggests under the channels, and only to who can add one", () => {
  assert.match(drawn([]), /Suggested.*Add Discord/);
  const one = drawn(["discord"]);
  assert.match(one, /Add Email/);
  assert.doesNotMatch(one, /Add Discord/);
  assert.doesNotMatch(drawn(["discord"], false), /Suggested/);
  assert.doesNotMatch(
    drawn(["discord", "discord", "email", "slack"]),
    /Suggested/,
  );
});

test("a second channel of one kind starts with a name no other has", () => {
  const named = (...names: string[]) =>
    names.map((name) => ({ kind: "discord" as const, name }));
  assert.equal(nextChannelName([], "discord", "Discord"), "");
  assert.equal(nextChannelName(of("email"), "discord", "Discord"), "");
  assert.equal(nextChannelName(named(""), "discord", "Discord"), "Discord 2");
  assert.equal(
    nextChannelName(named("", "Discord 3"), "discord", "Discord"),
    "Discord 4",
  );
});

test("a row sums up what its channel hears, never its secret address", () => {
  const row = (alerts: AlertKey[], url = "https://example.com/hooks/s3cret") =>
    renderToStaticMarkup(
      withIntl(
        createElement(ChannelRow, {
          instance: { ...channel("webhook", 0), url, alerts },
          canManage: true,
          testing: false,
          onOpen() {},
          onTest() {},
          onDelete() {},
          onToggle() {},
        }),
      ),
    );
  assert.match(row([...ALL_ALERTS]), /All alerts/);
  assert.match(row([...DEFAULT_ALERTS]), /Default alerts/);
  assert.match(row([]), /No alerts picked/);
  assert.match(
    row(["deployment_failed", "backup_failed"]),
    /Deployments, Back/,
  );
  assert.match(row([], ""), /Needs setup/);
  assert.match(row([]), />example\.com</);
  assert.doesNotMatch(row([]), /s3cret/);
});

test("the drawing lights the kinds that are on and stacks one added twice", () => {
  const art = (channels: NotificationChannelInstance[]) =>
    renderToStaticMarkup(
      withIntl(createElement(NotificationIllustration, { channels })),
    );
  const dots = (html: string) => html.split('data-move="alert"').length - 1;
  const tiles = (html: string) => html.split("<rect").length - 1;
  const off = art([]);
  assert.equal(dots(off), 0);
  assert.doesNotMatch(off, /data-move="ring"/);
  assert.equal(dots(art(of("discord", "discord", "email"))), 2);
  assert.equal(tiles(art(of("discord"))), tiles(off));
  assert.equal(tiles(art(of("discord", "discord"))), tiles(off) + 1);
  const five = of("email", "email", "email", "email", "email");
  assert.equal(tiles(art(five)), tiles(off) + 2);
  assert.equal(dots(art([{ ...channel("slack", 0), enabled: false }])), 0);
});

test("an alert group is ticked, half ticked or empty with its alerts", () => {
  const picked = renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(AlertPicker, {
          alerts: [
            ...ALERT_CATEGORIES[0].alerts,
            ALERT_CATEGORIES[1].alerts[0],
          ],
          onChange() {},
        }),
      ),
    ),
  );
  const state = (label: string) =>
    picked.match(
      new RegExp(`aria-checked="(\\w+)"[^>]*aria-label="${label}"`),
    )?.[1];
  assert.equal(state("Deployments"), "true");
  assert.equal(state("Apps"), "mixed");
  assert.equal(state("Databases"), "false");
});

test("a push channel comes with a switch for this device alone, once", () => {
  const rows = (kinds: NotificationChannel[]) =>
    drawn(kinds).split(">Notifications on this device<").length - 1;
  assert.equal(rows(["discord"]), 0);
  assert.equal(rows(["discord", "push"]), 1);
  assert.equal(rows(["push", "push"]), 1);
});
