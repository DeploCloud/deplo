import { builder } from "../builder";
import {
  listGithubApps,
  removeGithubApp,
  type GithubAppDTO,
  type GithubInstallationDTO,
} from "@/lib/data/github";
import { requireCapability } from "@/lib/membership";
import {
  resolveManifestBaseUrl,
  PUBLIC_URL_PLACEHOLDER,
} from "@/lib/public-url";
import {
  buildManifest,
  manifestCreateUrl,
  signConnectState,
} from "@/lib/github/manifest";

interface GithubConnectStart {
  actionUrl: string;
  manifest: string;
  state: string;
}

const GithubInstallationRef = builder
  .objectRef<GithubInstallationDTO>("GithubInstallation")
  .implement({
    description: "An installation of a connected GitHub App on a user or org.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      installationId: t.exposeInt("installationId"),
      appName: t.exposeString("appName", {
        description:
          "Name of the connected GitHub App this installation is of.",
      }),
      accountLogin: t.exposeString("accountLogin"),
      accountType: t.exposeString("accountType"),
      avatarUrl: t.exposeString("avatarUrl"),
    }),
  });

export const GithubAppRef = builder
  .objectRef<GithubAppDTO>("GithubApp")
  .implement({
    description: "A GitHub App connected to a team (no secrets exposed).",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      appId: t.exposeInt("appId"),
      slug: t.exposeString("slug"),
      name: t.exposeString("name"),
      htmlUrl: t.exposeString("htmlUrl"),
      createdAt: t.exposeString("createdAt"),
      installations: t.field({
        type: [GithubInstallationRef],
        description: "Installations of this App.",
        resolve: (a) => a.installations,
      }),
    }),
  });

const GithubConnectStartRef = builder
  .objectRef<GithubConnectStart>("GithubConnectStart")
  .implement({
    description:
      "Inputs for the browser's self-submitting form that creates a GitHub App.",
    fields: (t) => ({
      actionUrl: t.exposeString("actionUrl"),
      manifest: t.exposeString("manifest"),
      state: t.exposeString("state"),
    }),
  });

builder.queryFields((t) => ({
  githubApps: t.field({
    type: [GithubAppRef],
    authScopes: { loggedIn: true },
    description: "Connected GitHub Apps in the active team.",
    resolve: () => listGithubApps(),
  }),
}));

builder.mutationFields((t) => ({
  startGithubConnect: t.field({
    type: GithubConnectStartRef,
    authScopes: { capability: "manage_git" },
    unauthorizedError: () =>
      "You can’t connect GitHub with your role in this team. Ask a team admin for the Manage Git connections permission.",
    description:
      "Begin the GitHub App manifest flow; returns the form's POST target, manifest and signed state.",
    args: {
      org: t.arg.string({ required: false }),
      returnTo: t.arg.string({
        required: false,
        description:
          "In-app path to send the browser back to once the App is installed. Anything that is not a plain in-app route is ignored, and the flow ends on Settings → Git as before.",
      }),
    },
    resolve: async (_r, { org, returnTo }): Promise<GithubConnectStart> => {
      const { userId } = await requireCapability("manage_git");
      const base = resolveManifestBaseUrl();
      if (base === PUBLIC_URL_PLACEHOLDER) {
        throw new Error(
          "Set DEPLO_PUBLIC_URL to a public, externally-reachable URL (not localhost) so GitHub can reach this instance before connecting.",
        );
      }
      return {
        actionUrl: manifestCreateUrl(org ?? undefined),
        manifest: JSON.stringify(buildManifest(base)),
        state: signConnectState(userId, returnTo),
      };
    },
  }),
  removeGithubApp: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_git" },
    unauthorizedError: () =>
      "You can’t disconnect a GitHub App with your role in this team. Ask a team admin for the Manage Git connections permission.",
    description: "Disconnect a GitHub App and its installations. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await removeGithubApp(id);
      return true;
    },
  }),
}));
