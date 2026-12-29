import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildSchema,
  execute,
  parse,
  validate,
  type GraphQLSchema,
} from "graphql";

import { MCP_TOOLS } from "./tools/catalog";
import type { McpToolDef } from "./tools/tool-def";
import { stepsFor, type Step } from "./tools/steps";
import { APP_SETTING_STEPS } from "./tools/apps-settings";
import { DATABASE_SETTING_STEPS } from "./tools/databases-settings";
import { CAPABILITY_META } from "../capabilities";
import { TOKEN_PRESETS } from "../token-presets";
import { ALL_CAPABILITIES } from "../types/identity";

let cached: GraphQLSchema | undefined;
function sdl(): GraphQLSchema {
  cached ??= buildSchema(readFileSync("lib/graphql/schema.graphql", "utf8"));
  return cached;
}

const documentsOf = (t: McpToolDef) =>
  [t.query, ...(t.documents ?? [])].filter(Boolean);

test("every tool's GraphQL document is valid against the schema", () => {
  const failures: string[] = [];
  for (const t of MCP_TOOLS)
    for (const doc of documentsOf(t)) {
      try {
        const errors = validate(sdl(), parse(doc));
        for (const e of errors) failures.push(`${t.name}: ${e.message}`);
      } catch (e) {
        failures.push(`${t.name}: ${(e as Error).message}`);
      }
    }
  assert.deepEqual(failures, [], `\n  ${failures.join("\n  ")}\n`);
});

test("a tool either runs a document or has its own runner, never both or neither", () => {
  for (const t of MCP_TOOLS)
    assert.ok(
      Boolean(t.query) !== Boolean(t.run),
      `${t.name} must have exactly one of query / run`,
    );
});

test("tool names are unique, snake_case, and unprefixed", () => {
  const seen = new Set<string>();
  for (const t of MCP_TOOLS) {
    assert.ok(!seen.has(t.name), `duplicate tool name ${t.name}`);
    seen.add(t.name);
    assert.match(t.name, /^[a-z][a-z0-9_]*$/, `${t.name} is not snake_case`);
    assert.ok(
      !t.name.startsWith("deplo_"),
      `${t.name} is redundantly prefixed`,
    );
  }
});

test("no tool can reveal a secret", () => {
  for (const t of MCP_TOOLS) {
    assert.doesNotMatch(
      t.name,
      /reveal|secret_value|plaintext/i,
      `${t.name} looks like a secret-reveal tool`,
    );
    for (const doc of documentsOf(t))
      assert.doesNotMatch(
        doc,
        /\breveal[A-Z]/,
        `${t.name} calls a reveal* mutation`,
      );
  }
});

test("no tool runs an arbitrary command in a container", () => {
  for (const t of MCP_TOOLS)
    for (const doc of documentsOf(t))
      assert.doesNotMatch(
        doc,
        /\bexec(Console|DatabaseConsole)\b/,
        `${t.name} exposes container exec`,
      );
});

test("a tool that erases data says so in its name, and asks first", () => {
  for (const t of MCP_TOOLS) {
    if (!/\bWIPES\b|[Ff]actory reset/.test(`${t.title} ${t.description}`))
      continue;
    assert.match(
      t.name,
      /^(wipe|delete|destroy|remove)_/,
      `${t.name} erases data but its name does not say so`,
    );
    assert.equal(t.destructive, true, `${t.name} erases data unflagged`);
  }
});

// A ratchet: when tools go, lower the number. Raising it is a decision to state in the commit,
// since a rare setting is graphql_mutate's job rather than a new row.
const CEILING = { all: 165, mcpPreset: 46 };

test("the tool list does not grow by habit", () => {
  assert.equal(
    MCP_TOOLS.length,
    CEILING.all,
    "The MCP tool count moved: lower CEILING.all when tools go, raise it only as a decision.",
  );
  const preset = TOKEN_PRESETS.find((p) => p.id === "mcp")!;
  const seen = MCP_TOOLS.filter(
    (t) =>
      t.requires === null ||
      (t.requires !== "instanceAdmin" &&
        preset.capabilities.includes(t.requires)),
  ).length;
  assert.equal(
    seen,
    CEILING.mcpPreset,
    "What a default AI connection sees moved: keep it near 40, the range a model still picks well in.",
  );
});

const SETTINGS_TOOLS: [string, Step<never>[], Record<string, unknown>][] = [
  [
    "update_app_settings",
    APP_SETTING_STEPS as Step<never>[],
    {
      appId: "prj_1",
      name: "web",
      build: { buildMethod: "auto", port: 3000 },
      resources: { memoryMb: 512 },
      autoDeploy: true,
      framework: null,
      healthCheck: {
        type: "http",
        path: "/",
        intervalS: 30,
        timeoutS: 10,
        retries: 3,
        startPeriodS: 30,
      },
      restartWhenUnresponsive: true,
      replicas: 2,
      stickySessions: true,
      rollbackKeep: 3,
      buildServerId: null,
      buildFallback: false,
      composeUpArgs: null,
      deployHookEnabled: false,
      consoleEnabled: true,
    },
  ],
  [
    "update_database",
    DATABASE_SETTING_STEPS as Step<never>[],
    {
      databaseId: "db_1",
      name: "main",
      version: "17",
      resources: { memoryMb: 512 },
      environmentId: null,
      exposedPublicly: true,
      exposedPort: 15432,
      serverId: "srv_2",
    },
  ],
];

test("a settings tool reaches every one of its steps, and each one coerces", async () => {
  for (const [name, steps, every] of SETTINGS_TOOLS) {
    const tool = MCP_TOOLS.find((t) => t.name === name);
    assert.ok(tool, `${name} is gone - stale case`);
    const args = tool.input.parse(every) as never;
    assert.deepEqual(
      stepsFor(steps, args).map((s) => s.key),
      steps.map((s) => s.key),
      `${name}: a step the sample does not light is a step nothing tests`,
    );
    for (const step of steps) {
      assert.ok(
        tool.documents?.includes(step.query),
        `${name}: ${step.key} runs a document the table's checks never read`,
      );
      const result = await execute({
        schema: sdl(),
        document: parse(step.query),
        variableValues: step.variables(args),
        contextValue: {},
      });
      const coercion = (result.errors ?? []).filter((e) =>
        /got invalid value|was not provided|cannot represent/i.test(e.message),
      );
      assert.deepEqual(
        coercion.map((e) => e.message),
        [],
        `${name}.${step.key}`,
      );
    }
  }
});

test("a settings tool refuses a call that changes nothing, naming what it takes", () => {
  assert.throws(
    () => stepsFor(APP_SETTING_STEPS, { appId: "prj_1" }),
    /Pass at least one setting to change: name, build/,
  );
  assert.throws(
    () => stepsFor(DATABASE_SETTING_STEPS, { databaseId: "db_1" }),
    /Pass at least one setting to change: name, image/,
  );
});

test("a lone buildFallback keeps the build server it does not name", () => {
  const steps = stepsFor(APP_SETTING_STEPS, {
    appId: "prj_1",
    name: "web",
    buildFallback: true,
  });
  assert.deepEqual(
    steps.map((s) => s.key),
    ["name", "settings"],
  );
  const vars = steps[1].variables({
    appId: "prj_1",
    name: "web",
    buildFallback: true,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(vars)), {
    id: "prj_1",
    input: { buildFallback: true },
  });
});

test("null is a value a settings tool passes on, not a missing one", () => {
  assert.deepEqual(
    stepsFor(APP_SETTING_STEPS, {
      appId: "prj_1",
      framework: null,
      healthCheck: null,
      composeUpArgs: null,
    }).map((s) => s.key),
    ["healthCheck", "settings"],
  );
  const settings = APP_SETTING_STEPS.find((s) => s.key === "settings")!;
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        settings.variables({
          appId: "prj_1",
          framework: null,
          composeUpArgs: null,
        }),
      ),
    ).input,
    { composeUpArgs: null, framework: null },
  );
  assert.deepEqual(
    stepsFor(DATABASE_SETTING_STEPS, {
      databaseId: "db_1",
      environmentId: null,
    }).map((s) => s.key),
    ["environment"],
  );
});

test("every `requires` is a real capability, or instanceAdmin", () => {
  for (const t of MCP_TOOLS) {
    if (t.requires === null || t.requires === "instanceAdmin") continue;
    assert.ok(
      (ALL_CAPABILITIES as string[]).includes(t.requires),
      `${t.name} requires unknown capability ${t.requires}`,
    );
    assert.ok(
      CAPABILITY_META[t.requires],
      `${t.name} requires ${t.requires}, which has no catalogue entry`,
    );
  }
});

test("nothing is both read-only and destructive", () => {
  for (const t of MCP_TOOLS)
    assert.ok(
      !(t.destructive && t.readOnly),
      `${t.name} cannot be both read-only and destructive`,
    );
});

test("a paginated tool accepts limit and offset", () => {
  for (const t of MCP_TOOLS) {
    if (!t.paginate) continue;
    const shape = t.input.shape;
    assert.ok(shape.limit, `${t.name} paginates but takes no limit`);
    assert.ok(shape.offset, `${t.name} paginates but takes no offset`);
  }
});

test("every tool is described well enough to choose between", () => {
  for (const t of MCP_TOOLS) {
    assert.ok(t.title.length > 2, `${t.name} has no title`);
    assert.ok(
      t.description.length > 30,
      `${t.name}'s description is too thin to choose by: ${t.description}`,
    );
    assert.ok(t.group.length > 0, `${t.name} has no group`);
  }
});

test("a merged tool maps its own arguments", () => {
  for (const t of MCP_TOOLS) {
    if (!/@include|@skip/.test(t.query)) continue;
    assert.ok(
      t.variables,
      `${t.name} branches on a directive but has no variables mapper, so nothing computes its flags`,
    );
  }
});

test("an argument combination that lights no branch is refused", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["run_backup", { kind: "app", id: "prj_1" }, /destinationId/],
    [
      "move_app",
      { appId: "prj_1", folderId: "f", projectId: "p" },
      /not several/,
    ],
    ["set_backup_schedule", { name: "nightly" }, /needs name, destinationId/],
    ["set_basic_auth_user", { password: "x" }, /needs appId and username/],
    ["cancel_deployments", {}, /all: true for every one in the team/],
    ["cancel_deployments", { all: false }, /all: true for every one/],
    ["cancel_deployments", { id: "dep_1", appId: "prj_1" }, /not both/],
  ];
  for (const [name, args, expected] of cases) {
    const tool = MCP_TOOLS.find((t) => t.name === name);
    assert.ok(tool, `${name} is gone - stale case`);
    assert.throws(
      () => tool.variables!(args as never),
      expected,
      `${name} accepted ${JSON.stringify(args)}`,
    );
  }
});

test("import_env sends the parsed lines, notes included", () => {
  const tool = MCP_TOOLS.find((t) => t.name === "import_env")!;
  const long = "a long note ".repeat(200);
  const { entries } = tool.variables!({
    appId: "prj_1",
    blob: `A=1 # first\n# ${long}\nB=2`,
  } as never) as { entries: object[] };
  assert.deepEqual(entries[0], { key: "A", value: "1", note: "first" });
  // EnvEntryInput has no noteCut, and GraphQL refuses an unknown input field.
  assert.deepEqual(Object.keys(entries[1]), ["key", "value", "note"]);
});

test("a tool that replaces a whole list is flagged destructive", () => {
  for (const t of MCP_TOOLS)
    if (/wholesale|whole (variable )?list/i.test(t.description))
      assert.equal(
        t.destructive,
        true,
        `${t.name} drops whatever the caller leaves out, so the client must ask first`,
      );
});

test("a description stays short enough to read them all", () => {
  for (const t of MCP_TOOLS)
    assert.ok(
      t.description.length <= 220,
      `${t.name}'s description is ${t.description.length} characters: ${t.description}`,
    );
});

test("the escape hatch is present and honestly flagged", () => {
  const q = MCP_TOOLS.find((t) => t.name === "graphql_query");
  const m = MCP_TOOLS.find((t) => t.name === "graphql_mutate");
  assert.ok(q && m, "both passthrough tools must exist");
  assert.equal(q.readOnly, true);
  assert.ok(!q.destructive);
  assert.equal(m.destructive, true);
  assert.ok(!m.readOnly);
});

test("every branch of a merged tool coerces its variables", async () => {
  const cases: [string, Record<string, unknown>][] = [
    ["metrics", { kind: "app", id: "prj_1" }],
    ["metrics", { kind: "database", id: "db_1" }],
    ["metrics", { kind: "server", id: "srv_1" }],
    ["control_app", { appId: "prj_1", action: "start" }],
    ["control_app", { appId: "prj_1", action: "reload" }],
    ["control_database", { id: "db_1", action: "start" }],
    ["control_database", { id: "db_1", action: "stop" }],
    ["control_database", { id: "db_1", action: "restart" }],
    ["run_backup", { kind: "app", id: "prj_1", destinationId: "dst_1" }],
    ["run_backup", { kind: "database", id: "db_1", destinationId: "dst_1" }],
    ["run_backup", { kind: "schedule", id: "bk_1" }],
    ["move_app", { appId: "prj_1" }],
    ["move_app", { appId: "prj_1", folderId: "fld_1" }],
    ["move_app", { appId: "prj_1", projectId: "prc_1" }],
    ["move_app", { appId: "prj_1", environmentId: "environ_1" }],
    ["list_cron_jobs", { id: "prj_1" }],
    ["list_cron_jobs", { id: "db_1", kind: "database" }],
    [
      "create_cron_job",
      {
        id: "db_1",
        kind: "database",
        name: "n",
        command: "c",
        schedule: "0 3 * * *",
      },
    ],
    ["list_repos", { connectionId: "c" }],
    ["list_repos", { connectionId: "c", repo: "acme/site" }],
    [
      "set_backup_schedule",
      {
        name: "n",
        appId: "prj_1",
        destinationId: "dst_1",
        schedule: "0 3 * * *",
      },
    ],
    [
      "set_backup_schedule",
      { id: "bk_1", name: "n", destinationId: "dst_1", schedule: "0 3 * * *" },
    ],
    ["set_backup_schedule", { id: "bk_1", enabled: false }],
    ["set_basic_auth_user", { appId: "prj_1", username: "u", password: "p" }],
    ["set_basic_auth_user", { id: "bau_1", password: "p" }],
    ["update_project", { id: "prc_1", name: "n" }],
    ["update_project", { id: "prc_1", color: null }],
    ["update_environment", { id: "environ_1", name: "n" }],
    ["update_environment", { id: "environ_1", makeDefault: true }],
    ["update_environment", { id: "environ_1", branch: "main" }],
    ["update_folder", { id: "fld_1", name: "n" }],
    ["update_folder", { id: "fld_1", parentId: null }],
    ["update_folder", { id: "fld_1", color: "#fff" }],
    ["set_folder_access", { folderId: "fld_1", userId: "u", capabilities: [] }],
    [
      "set_folder_access",
      { folderId: "fld_1", userId: "u", capabilities: ["view"] },
    ],
    ["get_app_runtime", { id: "prj_1" }],
    ["get_app_runtime", { id: "db_1", kind: "database" }],
    ["delete_deployments", { ids: ["dep_1"] }],
    ["delete_deployments", { appId: "prj_1" }],
    ["metrics_history", { kind: "app", id: "prj_1" }],
    ["metrics_history", { kind: "database", id: "db_1" }],
    ["metrics_history", { kind: "server", id: "srv_1" }],
    ["logs", { kind: "app", id: "prj_1" }],
    ["logs", { kind: "database", id: "db_1", lines: 50, container: "c" }],
    ["set_preview_env_var", { appId: "prj_1", key: "K", value: "v" }],
    ["set_preview_env_var", { appId: "prj_1", key: "K" }],
    ["update_server", { serverId: "srv_1", role: "worker" }],
    ["update_server", { serverId: "srv_1", allTeams: true }],
    ["update_server", { serverId: "srv_1", deployConcurrency: 2 }],
    ["update_server", { serverId: "srv_1", timezone: "Europe/Rome" }],
    ["update_server", { serverId: "srv_1", buildFallback: true }],
    ["list_security_updates", {}],
    ["list_security_updates", { appId: "prj_1" }],
    ["list_security_updates", { databaseId: "db_1" }],
    ["cancel_deployments", { id: "dep_1" }],
    ["cancel_deployments", { appId: "prj_1" }],
    ["cancel_deployments", { serverId: "srv_1" }],
    ["cancel_deployments", { all: true }],
  ];

  for (const [name, args] of cases) {
    const t = MCP_TOOLS.find((x) => x.name === name);
    assert.ok(t, `${name} is gone - stale case`);
    const result = await execute({
      schema: sdl(),
      document: parse(t.query),
      variableValues: t.variables!(args as never),
      contextValue: {},
    });
    const coercion = (result.errors ?? []).filter((e) =>
      /got invalid value|was not provided|cannot represent/i.test(e.message),
    );
    assert.deepEqual(
      coercion.map((e) => e.message),
      [],
      `${name} with ${JSON.stringify(args)}`,
    );
  }
});

test("every merged tool is covered by the coercion table above", () => {
  const merged = MCP_TOOLS.filter((t) => /@include|@skip/.test(t.query)).map(
    (t) => t.name,
  );
  const covered = new Set(
    readFileSync("lib/mcp/tools.test.ts", "utf8")
      .split("const cases: [string, Record<string, unknown>][] = [")[1]
      .split("];")[0]
      .matchAll(/\["(\w+)",/g),
  );
  const names = new Set([...covered].map((m) => m[1]));
  for (const name of merged)
    assert.ok(names.has(name), `${name} branches but has no coercion case`);
});

test("a tool that can take a team's last App says the team may go, and carries the go-ahead", () => {
  for (const name of [
    "delete_app",
    "transfer_app",
    "delete_folder",
    "delete_project",
  ]) {
    const t = MCP_TOOLS.find((x) => x.name === name)!;
    assert.match(t.description, /last app.*deleteEmptyTeam/i, name);
    const args = { appId: "a", id: "i", teamId: "t", deleteEmptyTeam: true };
    const sent = t.variables?.(args as never) ?? args;
    assert.equal(sent.deleteEmptyTeam, true, name);
    assert.match(t.query, /deleteEmptyTeam: \$deleteEmptyTeam/, name);
  }
});
