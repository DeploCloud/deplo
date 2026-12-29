import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  freshDraft,
  rebaseDraft,
  rebaseFields,
  saveSections,
  summarize,
} from "./draft-model";

describe("save bar draft model", () => {
  test("an untouched field follows a refresh", () => {
    const s = rebaseDraft(freshDraft({ name: "a" }), { name: "b" });
    assert.deepEqual(s.value, { name: "b" });
    assert.deepEqual(s.saved, { name: "b" });
  });

  test("an edit in progress survives a refresh", () => {
    const edited = { ...freshDraft("a"), value: "mine" };
    const s = rebaseDraft(edited, "b");
    assert.equal(s.value, "mine");
    assert.equal(s.saved, "b");
  });

  test("an equal server value keeps the same state object", () => {
    const start = freshDraft({ n: 1 });
    assert.equal(rebaseDraft(start, { n: 1 }), start);
  });

  test("summarize counts dirty sections and the invalid ones among them", () => {
    assert.deepEqual(
      summarize([
        { dirty: true },
        { dirty: true, problem: "bad" },
        { dirty: false, problem: "ignored while clean" },
      ]),
      { count: 2, problems: 1 },
    );
  });

  test("a section with several bad fields counts each of them", () => {
    assert.deepEqual(
      summarize([{ dirty: true, problem: ["too long", "not a link"] }]),
      { count: 1, problems: 2 },
    );
  });

  test("a failed or throwing section does not stop the others", async () => {
    const order: string[] = [];
    const errors: unknown[] = [];
    const res = await saveSections(
      [
        { save: async () => (order.push("a"), true) },
        { save: async () => (order.push("b"), false) },
        {
          save: async () => {
            order.push("c");
            throw new Error("boom");
          },
        },
        { save: async () => (order.push("d"), true) },
      ],
      (e) => errors.push(e),
    );
    assert.deepEqual(order, ["a", "b", "c", "d"]);
    assert.deepEqual(res, { saved: 2, failed: 2 });
    assert.equal(errors.length, 1);
  });
});

const saved = {
  name: "Developer",
  capabilities: ["view", "deploy_apps"],
  scope: { projectIds: ["prc_1"], appIds: ["prj_1"] } as {
    projectIds: string[];
    environmentIds?: string[];
    appIds: string[];
  },
};

test("an untouched form follows what was saved elsewhere", () => {
  const after = {
    name: "Developer",
    capabilities: ["view"],
    scope: { projectIds: ["prc_1"], appIds: ["prj_1", "prj_2"] },
  };
  assert.deepEqual(rebaseFields(saved, saved, after), after);
});

test("an edit in progress stays, and only that", () => {
  const current = { ...saved, name: "Deployer" };
  const after = { ...saved, capabilities: ["view"] };
  assert.deepEqual(rebaseFields(current, saved, after), {
    ...after,
    name: "Deployer",
  });
});

test("order and an empty list are not an edit", () => {
  const current = {
    ...saved,
    capabilities: ["deploy_apps", "view"],
    scope: { ...saved.scope, environmentIds: [] },
  };
  const after = {
    ...saved,
    capabilities: ["view"],
    scope: { projectIds: [], appIds: [] },
  };
  assert.deepEqual(rebaseFields(current, saved, after), after);
});
