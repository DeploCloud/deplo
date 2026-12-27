import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { ReviewStep } from "./review-step";
import type { PlanService } from "./types";

function service(sourceId: string, status: PlanService["status"]): PlanService {
  return {
    sourceId,
    kind: "application",
    name: sourceId,
    targetKind: "app",
    status,
    sourceServerId: "",
    buildsFromSource: false,
    engine: null,
    exposedPort: null,
    domains: [],
    logo: null,
    notes: [],
  };
}

function render(chosen: string[]): string {
  const servers = [{ id: "srv_1", name: "box" }];
  return renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(ReviewStep, {
          kind: "dokploy",
          groups: [
            {
              key: "g1",
              team: { name: "Acme", avatarUrl: null },
              landsIn: { name: "Acme", avatarUrl: null, isNew: false },
              target: { kind: "existing", teamId: "team_1" },
              image: null,
              plan: {
                platform: "dokploy",
                sourceUrl: "http://panel.test:3000",
                orgName: null,
                otherTeams: null,
                servers: [],
                members: [],
                projects: [
                  {
                    sourceId: "p1",
                    name: "Blink",
                    exists: true,
                    environments: [
                      {
                        sourceId: "e1",
                        name: "production",
                        exists: true,
                        services: [
                          service("web", "new"),
                          service("notes", "exists"),
                          service("shop", "exists"),
                        ],
                      },
                    ],
                  },
                ],
              },
              servers,
              buildServers: servers,
            },
          ],
          chosen: new Set(chosen),
          setChosen: () => {},
          placements: {},
          setPlacements: () => {},
          canExposePorts: false,
          targetTeams: [{ id: "team_1", name: "Acme", avatarUrl: null }],
          onRetarget: () => {},
          onSetImage: () => {},
          onBack: () => {},
          onStart: () => {},
          starting: false,
        }),
      ),
    ),
  );
}

const ASKS = /aria-haspopup="dialog"[^>]*>Start migration</;

test("bringing again what is already here names it and asks first", () => {
  const html = render(["web", "notes", "shop"]);
  assert.match(html, /Already here: notes, shop\. /);
  assert.match(html, ASKS);
});

test("a first migration starts without a second question", () => {
  const html = render(["web"]);
  assert.doesNotMatch(html, /replaces what is here/);
  assert.match(html, />Start migration</);
  assert.doesNotMatch(html, ASKS);
});
