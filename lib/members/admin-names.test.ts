import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { adminNamesSuffix } from "./admin-names";

describe("adminNamesSuffix", () => {
  it("names up to three admins with or", () => {
    assert.equal(adminNamesSuffix([]), "");
    assert.equal(adminNamesSuffix(["Alex"]), ": Alex");
    assert.equal(adminNamesSuffix(["Alex", "Sam"]), ": Alex or Sam");
    assert.equal(adminNamesSuffix(["A", "B", "C", "D"]), ": A, B, or C");
  });
});
