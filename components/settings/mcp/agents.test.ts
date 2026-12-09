import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "./agents";
import { messagesFor } from "@/lib/i18n/catalog";
import { LOCALES } from "@/lib/i18n/locales";

const args = { url: "https://deplo.example.com/api/mcp", token: "deplo_x" };

describe("MCP agent setup", () => {
  // The picker's cards are narrow: the longest blurb that still fits is "Something else"'s.
  it("keeps every blurb to one line of the agent picker", () => {
    for (const locale of LOCALES) {
      const words = messagesFor(locale).mcp.agents;
      const fits = words.other.blurb.length;
      for (const a of AGENTS) {
        const blurb = words[a.id].blurb;
        assert.ok(blurb.length <= fits, `${locale} ${a.id}: "${blurb}"`);
      }
    }
  });

  // A per-project setup vanishes in every other folder and leaks the token into a repo.
  it("installs every agent for the whole machine, never one project", () => {
    for (const a of AGENTS.filter((a) => a.kind === "token")) {
      if (a.form === "command") {
        assert.match(a.snippet(args), /--scope user/, a.id);
      } else if (a.file) {
        assert.ok(a.file.startsWith("~/") || a.file === "mcp.json", a.id);
      }
    }
  });
});
