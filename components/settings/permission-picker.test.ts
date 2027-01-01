import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createElement,
  isValidElement,
  type ComponentProps,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import { PermissionPicker } from "./permission-picker";

type Props = Record<string, unknown> & { children?: ReactNode };

/** The props of the element whose only child is `text`. */
function saying(node: ReactNode, text: string): Props | null {
  if (Array.isArray(node))
    return node.reduce<Props | null>((f, n) => f ?? saying(n, text), null);
  if (!isValidElement<Props>(node)) return null;
  const { props } = node;
  return props.children === text ? props : saying(props.children, text);
}

function drawn(props: ComponentProps<typeof PermissionPicker>): ReactNode {
  let tree: ReactNode;
  function Probe() {
    tree = PermissionPicker(props);
    return null;
  }
  renderToStaticMarkup(withIntl(createElement(Probe)));
  return tree;
}

const reach = (name: string, r: "team" | "instance") => ({
  name,
  label: name,
  reach: r,
});
const groups = [
  {
    slug: "up",
    name: "Uptime",
    iconUrl: null,
    permissions: [
      reach("ext.up.read", "team"),
      reach("ext.up.write", "team"),
      reach("ext.up.all", "instance"),
    ],
  },
];

test("the count and Clear all cover the extensions' permissions too", () => {
  let granted = ["ext.up.read"];
  const tree = drawn({
    capabilities: ["view"],
    onChange: () => {},
    extensions: {
      groups,
      granted,
      onChange: (names) => (granted = names),
      muted: [],
    },
  });
  // Two can be given: instance reach is given to nobody here.
  const total = ALL_CAPABILITIES.length - 1 + 2;
  assert.ok(saying(tree, `1 of ${total} granted`));
  const clear = saying(tree, "Clear all");
  assert.ok(clear);
  (clear.onClick as () => void)();
  assert.deepEqual(granted, []);
});

test("collapsible groups start closed, and still count and select", () => {
  const html = (collapsible: boolean) =>
    renderToStaticMarkup(
      withIntl(
        createElement(
          TooltipProvider,
          null,
          createElement(PermissionPicker, {
            capabilities: ["view", "deploy_apps"],
            onChange: () => {},
            collapsible,
          }),
        ),
      ),
    );
  assert.match(html(true), /aria-expanded="false"/);
  assert.doesNotMatch(html(true), /aria-expanded="true"/);
  assert.match(html(true), />1\/\d+</);
  assert.match(html(true), /Select all/);
  assert.doesNotMatch(html(false), /aria-expanded/);
});
