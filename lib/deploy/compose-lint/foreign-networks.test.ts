import { test } from "node:test";
import assert from "node:assert/strict";

import { composeJoinsForeignNetwork } from "./networks";

test("composeJoinsForeignNetwork: an external/pinned/host-bridged network join needs the grant", () => {
  const joins = (nets: string) =>
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks: [v]\n${nets}`,
    );
  assert.equal(
    joins(`networks:\n  v:\n    external: true\n    name: someone-elses-net`),
    true,
  );
  assert.equal(joins(`networks:\n  v:\n    name: someone-elses-net`), true);
  assert.equal(joins(`networks:\n  v:\n    external: true`), true);
  assert.equal(
    joins(`networks:\n  v:\n    external:\n      name: someone-elses-net`),
    true,
  );
  assert.equal(
    joins(
      `networks:\n  v:\n    driver: macvlan\n    driver_opts:\n      parent: eth0`,
    ),
    true,
  );
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks:\n      v: null\nnetworks:\n  v:\n    external: true\n    name: someone-elses-net`,
    ),
    true,
  );
});

test("composeJoinsForeignNetwork: an app's own network, and the shared one, stay free", () => {
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks: [internal]\nnetworks:\n  internal: {}`,
    ),
    false,
  );
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks: [deplo]\nnetworks:\n  deplo:\n    external: true`,
    ),
    false,
  );
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks: [sneaky]\nnetworks:\n  sneaky:\n    external: true\n    name: deplo`,
    ),
    false,
  );
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\nnetworks:\n  v:\n    external: true\n    name: someone-elses-net`,
    ),
    false,
  );
  assert.equal(
    composeJoinsForeignNetwork(`services:\n  a:\n    image: nginx`),
    false,
  );
});

test("composeJoinsForeignNetwork: a network Deplo mints is rewritten, not gated", () => {
  for (const name of [
    "deplo-env-environ_victim",
    "deplo-team-team_victim",
    "deplo-preview-shop__pr-1",
  ]) {
    assert.equal(
      composeJoinsForeignNetwork(
        `services:\n  a:\n    image: x\n    networks: [v]\nnetworks:\n  v:\n    external: true\n    name: ${name}`,
      ),
      false,
    );
    assert.equal(
      composeJoinsForeignNetwork(
        `services:\n  a:\n    image: x\nnetworks:\n  default:\n    external: true\n    name: ${name}`,
      ),
      false,
    );
  }
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\nnetworks:\n  default:\n    external: true\n    name: someone-elses-net`,
    ),
    true,
  );
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\n    networks: [v]\nnetworks:\n  v:\n    external: true\n    name: deplo-victim_default`,
    ),
    false,
  );
});

test("composeJoinsForeignNetwork: a foreign `default` counts though no service names it", () => {
  // The render puts every service on `default` as soon as one is kept off the Environment's network.
  assert.equal(
    composeJoinsForeignNetwork(
      `services:\n  postgres:\n    image: x\n    networks: [own]\nnetworks:\n  own: {}\n  default:\n    external: true\n    name: host`,
    ),
    true,
  );
});

test("composeJoinsForeignNetwork: public subnets and a driver from a variable need the grant", () => {
  const with_ = (body: string) =>
    composeJoinsForeignNetwork(
      `services:\n  a:\n    image: x\nnetworks:\n  default:\n    ${body}`,
    );
  // The bridge would take that range's traffic for the whole server.
  for (const subnet of [
    "8.8.8.0/24",
    "0.0.0.0/1",
    "10.0.0.0/4",
    "169.254.169.0/24",
    "2606:4700::/32",
    "${NET}",
  ])
    assert.equal(
      with_(`ipam: {config: [{subnet: "${subnet}"}]}`),
      true,
      subnet,
    );
  for (const subnet of [
    "172.28.0.0/16",
    "10.5.0.0/24",
    "192.168.90.0/24",
    "fd00:1::/64",
  ])
    assert.equal(
      with_(`ipam: {config: [{subnet: "${subnet}"}]}`),
      false,
      subnet,
    );
  assert.equal(with_('driver: "${D:-macvlan}"'), true);
  assert.equal(with_("ipam: {driver: default}"), false);
});
