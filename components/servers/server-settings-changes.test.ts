import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  concurrencyValue,
  rebaseDraft,
  roleWarning,
  settingsChanges,
  type ServerSettings,
} from "./server-settings-changes";

const saved: ServerSettings = {
  name: "eu-1",
  allTeams: false,
  teamIds: ["t1", "t2"],
  role: "everything",
  concurrency: "1",
  buildFallback: false,
  addressMode: "ipv4",
  manualAddress: "",
  timezone: "Etc/UTC",
};

describe("settingsChanges", () => {
  it("finds nothing in an untouched form", () => {
    assert.deepEqual(settingsChanges(saved, { ...saved }), []);
  });

  it("ignores team order and surrounding spaces", () => {
    const draft = {
      ...saved,
      name: " eu-1 ",
      teamIds: ["t2", "t1"],
      concurrency: "1 ",
    };
    assert.deepEqual(settingsChanges(saved, draft), []);
  });

  it("lists every changed field in write order", () => {
    const draft: ServerSettings = {
      name: "eu-one",
      allTeams: true,
      teamIds: [],
      role: "build",
      concurrency: "4",
      buildFallback: true,
      addressMode: "manual",
      manualAddress: "203.0.113.7",
      timezone: "Europe/Rome",
    };
    assert.deepEqual(settingsChanges(saved, draft), [
      "name",
      "access",
      "role",
      "concurrency",
      "buildFallback",
      "address",
      "timezone",
    ]);
  });

  it("sees a new manual address but not an unloaded timezone", () => {
    const manual = {
      ...saved,
      addressMode: "manual" as const,
      manualAddress: "203.0.113.7",
    };
    assert.deepEqual(
      settingsChanges(manual, {
        ...manual,
        manualAddress: "203.0.113.8",
        timezone: "",
      }),
      ["address"],
    );
  });

  it("counts a different team set only while access is restricted", () => {
    assert.deepEqual(settingsChanges(saved, { ...saved, teamIds: ["t1"] }), [
      "access",
    ]);
    const open = { ...saved, allTeams: true, teamIds: [] };
    assert.deepEqual(settingsChanges(open, { ...open, teamIds: ["t9"] }), []);
  });
});

describe("concurrencyValue", () => {
  it("takes a whole number from 1 to 50", () => {
    assert.equal(concurrencyValue("1"), 1);
    assert.equal(concurrencyValue(" 50 "), 50);
  });

  it("refuses anything else", () => {
    for (const raw of ["", "0", "51", "2.5", "abc", "-1"])
      assert.equal(concurrencyValue(raw), null, raw);
  });
});

describe("rebaseDraft", () => {
  it("takes the new saved value only where the draft was untouched", () => {
    const after = {
      ...saved,
      name: "eu-2",
      concurrency: "3",
      timezone: "Europe/Rome",
    };
    const draft = { ...saved, concurrency: "8" };
    assert.deepEqual(rebaseDraft(saved, after, draft), {
      ...after,
      concurrency: "8",
    });
  });
});

describe("roleWarning", () => {
  const everything = { role: "everything" as const, dockerVersion: "27.3.1" };

  it("lets an empty server stop running apps without a word", () => {
    assert.equal(roleWarning(everything, "build", false), null);
    assert.equal(roleWarning(everything, "storage", false), null);
  });

  it("stops a server that still runs apps or databases", () => {
    assert.equal(roleWarning(everything, "build", true), "inUse");
    assert.equal(roleWarning(everything, "storage", true), "inUse");
  });

  it("warns a build server it gets no domains until reinstalled", () => {
    const build = { role: "build" as const, dockerVersion: "27.3.1" };
    assert.equal(roleWarning(build, "everything", false), "noProxy");
    assert.equal(roleWarning(build, "storage", false), null);
  });

  it("keeps a backups server installed without Docker where it is", () => {
    const stuck = { role: "storage" as const, dockerVersion: "" };
    assert.equal(roleWarning(stuck, "everything", false), "noDocker");
    assert.equal(roleWarning(stuck, "build", false), "noDocker");
    assert.equal(roleWarning(stuck, "storage", false), null);
    const withDocker = { role: "storage" as const, dockerVersion: "27.3.1" };
    assert.equal(roleWarning(withDocker, "everything", false), null);
  });
});
