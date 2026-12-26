import assert from "node:assert/strict";
import { test } from "node:test";

import { addressAt, freeIn, isInside, overlap, parseSubnet } from "./ip-subnet";

test("a subnet loses its host bits, in both families", () => {
  assert.equal(parseSubnet("203.0.113.44/29")?.cidr, "203.0.113.40/29");
  assert.equal(parseSubnet("203.0.113.44/29")?.size, BigInt(8));
  assert.equal(parseSubnet(" 2001:DB8:0:1::5/64 ")?.cidr, "2001:db8:0:1::/64");
  assert.equal(parseSubnet("203.0.113.44/32")?.cidr, "203.0.113.44/32");
  for (const bad of [
    "203.0.113.44",
    "203.0.113.300/24",
    "203.0.113.0/33",
    "10.0.0.0/8",
    "2001::/16",
    "2001:db8::/129",
    "example.com/24",
    "",
  ])
    assert.equal(parseSubnet(bad), null, bad);
});

test("what is inside, what overlaps, and what is free", () => {
  const s = parseSubnet("203.0.113.40/29")!;
  assert.ok(isInside(s, "203.0.113.47"));
  assert.ok(!isInside(s, "203.0.113.48"));
  assert.ok(!isInside(s, "2001:db8::1"));
  assert.ok(overlap(s, parseSubnet("203.0.113.0/24")!));
  assert.ok(!overlap(s, parseSubnet("203.0.113.48/29")!));
  assert.equal(addressAt(s, BigInt(7)), "203.0.113.47");
  const six = parseSubnet("2001:db8::/64")!;
  assert.deepEqual(freeIn(six, new Set(["2001:db8::", "2001:db8::1"]), 2), [
    "2001:db8::2",
    "2001:db8::3",
  ]);
  assert.deepEqual(
    freeIn(parseSubnet("203.0.113.44/31")!, new Set(["203.0.113.44"]), 5),
    ["203.0.113.45"],
  );
});
