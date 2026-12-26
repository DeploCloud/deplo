import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import type { AppSlot } from "@/lib/data/extension-slots";
import { AppSlots } from "./app-slots";

const page = {
  path: "/more",
  title: "More",
  href: "/extensions/up/more",
  iconUrl: null,
};
const slot: AppSlot = {
  installationId: "ext_1",
  name: "Uptime",
  iconUrl: null,
  title: "Uptime",
  page: null,
  badge: null,
  actions: [{ label: "More", page, modal: true }],
  frame: { base: "/api/extensions/ext_1/ui", pages: [page], messages: {} },
};

type Props = Record<string, unknown>;

/** The props of every element that has `name`. */
function having(node: ReactNode, name: string): Props[] {
  if (Array.isArray(node)) return node.flatMap((n) => having(n, name));
  if (!isValidElement<Props>(node)) return [];
  const { props } = node;
  return [
    ...(name in props ? [props] : []),
    ...having(props.children as ReactNode, name),
  ];
}

/** AppSlots with `first`, then, once `act` ran on what it drew, with `then`. */
function redrawn(
  first: AppSlot[],
  act: (drawn: ReactNode) => void,
  then: AppSlot[],
): ReactNode {
  let drawn: ReactNode;
  let acted = false;
  function Probe() {
    drawn = AppSlots({
      app: { id: "prj_1", name: "Web" },
      slots: acted ? then : first,
    });
    if (!acted) {
      acted = true;
      act(drawn);
    }
    return null;
  }
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as AppRouterInstance },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/apps/web" },
        createElement(Probe),
      ),
    ),
  );
  return drawn;
}

test("a page open in a dialog outlives the row a failure takes away", () => {
  const token = { token: "ect1.x.y", expiresAt: 0 };
  const after = redrawn(
    [slot],
    (drawn) => {
      const [row] = having(drawn, "app");
      (row.onOpen as (o: unknown) => void)({ slot, page, token });
    },
    [],
  );
  assert.equal(having(after, "app").length, 0, "the row is gone");
  const [dialog] = having(after, "opened");
  assert.equal(dialog?.open, true);
  assert.deepEqual(dialog.opened, { slot, page, token });
});

test("with no slot nothing is drawn", () => {
  const drawn = redrawn([], () => {}, []);
  assert.deepEqual(having(drawn, "className"), []);
  assert.deepEqual(having(drawn, "opened"), []);
});
