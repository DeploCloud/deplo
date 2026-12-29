import * as z from "zod";
import { appId, tool, type McpToolDef } from "./tool-def";
import { NOTE_MAX, parseEnvFile } from "../../env-file";

export const ENV: McpToolDef[] = [
  tool({
    name: "list_env",
    title: "List environment variables",
    description:
      "An app's variables. Secret values are masked and there is no way to reveal them over MCP - read the key names, not the values.",
    group: "Environment",
    // manage_env, not view: without it listEnv answers an empty list, which reads as "no variables".
    requires: "manage_env",
    readOnly: true,
    idempotent: true,
    input: z.object({ appId }),
    query: /* GraphQL */ `
      query McpListEnv($appId: ID!) {
        env(appId: $appId) {
          id
          key
          value
          type
          isMasked
          note
          targets
          updatedAt
        }
      }
    `,
  }),
  tool({
    name: "set_env_var",
    title: "Set an environment variable",
    description:
      "Create one variable, or update a plain one. Mark it secret unless it is genuinely public - a secret can never be edited afterwards, only deleted. Takes effect on the next deploy.",
    group: "Environment",
    requires: "manage_env",
    idempotent: true,
    input: z.object({
      appId,
      key: z.string(),
      value: z.string(),
      secret: z
        .boolean()
        .optional()
        .describe(
          "Store masked (default true). Only set false for public values.",
        ),
      note: z
        .string()
        .max(NOTE_MAX)
        .optional()
        .describe(
          "What the variable is for. Readable by anyone who can see the variable, so never a secret.",
        ),
    }),
    query: /* GraphQL */ `
      mutation McpUpsertEnv($input: UpsertEnvInput!) {
        upsertEnv(input: $input) {
          id
          key
          type
          isMasked
        }
      }
    `,
    variables: (a) => ({
      input: {
        appId: a.appId,
        key: a.key,
        value: a.value,
        type: a.secret === false ? "plain" : "secret",
        note: a.note,
      },
    }),
  }),
  tool({
    name: "set_env_note",
    title: "Set an environment variable's note",
    description:
      "Say what a variable is for, or remove the note. Works on secrets too, and changes nothing that is deployed.",
    group: "Environment",
    requires: "manage_env",
    idempotent: true,
    input: z.object({
      id: z.string().describe("The variable's id, from list_env."),
      note: z
        .string()
        .max(NOTE_MAX)
        .optional()
        .describe("Omit or leave empty to remove the note."),
    }),
    query: /* GraphQL */ `
      mutation McpSetEnvNote($id: ID!, $note: String) {
        setEnvNote(id: $id, note: $note) {
          id
          key
          note
        }
      }
    `,
  }),
  tool({
    name: "delete_env_var",
    title: "Delete an environment variable",
    description: "Remove one variable. Takes effect on the next deploy.",
    group: "Environment",
    requires: "manage_env",
    destructive: true,
    input: z.object({
      id: z.string().describe("The variable's id, from list_env."),
    }),
    query: /* GraphQL */ `
      mutation McpDeleteEnv($id: ID!) {
        deleteEnv(id: $id)
      }
    `,
  }),
  tool({
    name: "import_env",
    title: "Import a .env file",
    description:
      "Bulk-add variables from .env text. Every line lands as plain, so a key that already exists as a secret is skipped and counted, never overwritten. A comment above a line, or after its value, becomes that variable's note.",
    group: "Environment",
    requires: "manage_env",
    input: z.object({
      appId,
      blob: z.string().describe("The .env file's contents."),
    }),
    query: /* GraphQL */ `
      mutation McpImportEnv($appId: ID!, $entries: [EnvEntryInput!]!) {
        addEnv(id: $appId, entries: $entries) {
          added
          skippedSecrets
        }
      }
    `,
    variables: (a) => ({
      appId: a.appId,
      entries: parseEnvFile(a.blob).map(({ key, value, note }) => ({
        key,
        value,
        note,
      })),
    }),
  }),
];

export const SHARED_ENV: McpToolDef[] = [
  tool({
    name: "list_shared_vars",
    title: "List shared variables",
    description:
      "Variables the whole team can reuse, with which apps each one is linked to. Secret values are masked, as everywhere else.",
    group: "Environment",
    requires: "manage_env",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpSharedVars {
        sharedVars {
          id
          key
          type
          masked
          note
          teamWide
          appIds
          updatedAt
        }
      }
    `,
  }),
];

const SAVE_SHARED_VAR = /* GraphQL */ `
  mutation McpSaveSharedVar($input: SaveSharedVarInput!) {
    saveSharedVar(input: $input) {
      id
      key
      type
      teamWide
      appIds
    }
  }
`;

interface SharedVarReach {
  id: string;
  teamWide: boolean;
  projectIds: string[];
  environmentIds: string[];
}

// An edit that says nothing of where the variable applies keeps it there.
const SHARED_VAR_REACH = /* GraphQL */ `
  query McpSharedVarReach {
    sharedVars {
      id
      teamWide
      projectIds
      environmentIds
    }
  }
`;

export const APP_SHARED_ENV: McpToolDef[] = [
  tool({
    name: "list_app_shared_vars",
    title: "List the shared variables an app can use",
    description:
      "Every shared variable in reach of one app, and whether it is linked (injected) into it. Values are masked.",
    group: "Environment",
    requires: "manage_env",
    readOnly: true,
    idempotent: true,
    input: z.object({ appId }),
    query: /* GraphQL */ `
      query McpAppSharedVars($appId: ID!) {
        sharedVarsForApp(appId: $appId) {
          id
          key
          type
          masked
          note
          scope
          linked
          inScope
          targets
        }
      }
    `,
  }),
  tool({
    name: "save_shared_var",
    title: "Create or edit a shared variable",
    description:
      "Create a shared variable, or change one by passing its id. Say where it applies: the whole team, projects, environments or single apps. Linking it to an app is a separate step (link_shared_var).",
    group: "Environment",
    requires: "manage_env",
    input: z.object({
      id: z.string().optional().describe("Edit this one; omit to create."),
      key: z.string(),
      value: z.string(),
      secret: z.boolean().optional().describe("Store it masked."),
      note: z
        .string()
        .max(NOTE_MAX)
        .optional()
        .describe(
          "What the variable is for. Readable by anyone who can see it, so never a secret.",
        ),
      teamWide: z
        .boolean()
        .optional()
        .describe("Offer it to every app of the team."),
      projectIds: z.array(z.string()).optional(),
      environmentIds: z.array(z.string()).optional(),
      appIds: z.array(z.string()).optional(),
      targets: z
        .array(z.enum(["production", "preview"]))
        .optional()
        .describe("Where it is injected. Default both."),
    }),
    query: "",
    documents: [SHARED_VAR_REACH, SAVE_SHARED_VAR],
    run: async (a, ctx) => {
      const { runGraphql } = await import("../execute");
      const answer = async (doc: string, vars: Record<string, unknown>) => {
        const { data, error } = await runGraphql(doc, vars, ctx);
        if (error) throw new Error(error);
        return data;
      };
      const reachGiven = [a.teamWide, a.projectIds, a.environmentIds].some(
        (v) => v !== undefined,
      );
      const now =
        a.id && !reachGiven
          ? (
              (await answer(SHARED_VAR_REACH, {})) as {
                sharedVars: SharedVarReach[];
              }
            ).sharedVars.find((v) => v.id === a.id)
          : undefined;
      return answer(SAVE_SHARED_VAR, {
        input: {
          id: a.id,
          key: a.key,
          value: a.value,
          type: a.secret ? "secret" : "plain",
          teamWide: a.teamWide ?? now?.teamWide ?? false,
          projectIds: a.projectIds ?? now?.projectIds ?? [],
          environmentIds: a.environmentIds ?? now?.environmentIds ?? [],
          appIds: a.appIds,
          targets: a.targets,
          note: a.note,
        },
      });
    },
  }),
  tool({
    name: "set_shared_var_note",
    title: "Set a shared variable's note",
    description:
      "Say what a shared variable is for, or remove the note. Works on secrets too, and changes nothing that is deployed.",
    group: "Environment",
    requires: "manage_env",
    idempotent: true,
    input: z.object({
      id: z.string().describe("From list_shared_vars."),
      note: z
        .string()
        .max(NOTE_MAX)
        .optional()
        .describe("Omit or leave empty to remove the note."),
    }),
    query: /* GraphQL */ `
      mutation McpSetSharedVarNote($id: ID!, $note: String) {
        setSharedVarNote(id: $id, note: $note)
      }
    `,
  }),
  tool({
    name: "link_shared_var",
    title: "Link or unlink a shared variable to an app",
    description:
      "Inject a shared variable into an app (linked true) or stop (false). Shared variables are opt-in per app.",
    group: "Environment",
    requires: "manage_env",
    idempotent: true,
    input: z.object({
      varId: z.string().describe("From list_shared_vars."),
      appId,
      linked: z.boolean(),
    }),
    query: /* GraphQL */ `
      mutation McpLinkSharedVar($varId: ID!, $appId: ID!, $linked: Boolean!) {
        setSharedVarAppLink(varId: $varId, appId: $appId, linked: $linked)
      }
    `,
  }),
  tool({
    name: "delete_shared_var",
    title: "Delete a shared variable",
    description:
      "Remove a shared variable from every app it was linked to. Takes effect on their next deploy.",
    group: "Environment",
    requires: "manage_env",
    destructive: true,
    input: z.object({ id: z.string().describe("From list_shared_vars.") }),
    query: /* GraphQL */ `
      mutation McpDeleteSharedVar($id: ID!) {
        deleteSharedVar(id: $id)
      }
    `,
  }),
];
