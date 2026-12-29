import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import { DEFAULT_GIT_DEPLOY_OPTIONS } from "@/components/apps/git-deploy-options";
import { withMethodChoice } from "@/lib/apps/build-method";
import { buildConfigFor } from "@/lib/frameworks";
import { messagesFor } from "@/lib/i18n/catalog";

import { buildCreateAppInput, withImagePort } from "./create-app";

type Args = Parameters<typeof buildCreateAppInput>[0];

const repoApp = (over: Partial<Args> = {}): Args => ({
  name: "web",
  serverId: "srv_1",
  buildServerId: null,
  source: "github",
  isTemplate: false,
  useCompose: false,
  templateCompose: false,
  compose: "",
  composeDiags: [],
  composeUpArgs: "",
  composeArgsProblem: null,
  ghSelection: {
    installationId: "inst_1",
    fullName: "acme/web",
    branch: "main",
  },
  gitValue: {
    provider: "git",
    url: "",
    repo: "",
    branch: "main",
    connectionId: null,
  },
  dockerImage: "",
  gitOptions: DEFAULT_GIT_DEPLOY_OPTIONS,
  buildsImage: true,
  build: buildConfigFor({ methodAuto: true }),
  envRows: [],
  sharedIds: [],
  usesGit: true,
  autoDeploy: true,
  shouldDeploy: true,
  primaryService: null,
  routeCandidates: [],
  extraRouted: [],
  t: createTranslator({
    locale: "en",
    messages: messagesFor("en"),
    namespace: "newApp",
  }),
  ...over,
});

const methodSent = (args: Args) =>
  (buildCreateAppInput(args)?.build as { buildMethod: string }).buildMethod;

test("a new app built from code asks Deplo to detect its build method", () => {
  assert.equal(methodSent(repoApp()), "auto");
  assert.equal(
    methodSent(repoApp({ source: "upload", usesGit: false })),
    "auto",
  );
});

test("a method picked under Advanced is sent as picked, and picking auto again undoes it", () => {
  const picked = withMethodChoice(
    buildConfigFor({ methodAuto: true }),
    "dockerfile",
  );
  assert.equal(methodSent(repoApp({ build: picked })), "dockerfile");
  assert.equal(
    methodSent(repoApp({ build: withMethodChoice(picked, "auto") })),
    "auto",
  );
});

test("an image or a compose stack still sends what it did before", () => {
  const image = repoApp({
    source: "docker-image",
    dockerImage: "nginx:1.27",
    buildsImage: false,
    usesGit: false,
  });
  assert.equal(methodSent(image), "dockerfile");
  const stack = repoApp({
    source: "compose",
    useCompose: true,
    compose: "services:\n  web:\n    image: nginx\n",
    buildsImage: false,
    usesGit: false,
  });
  assert.equal(methodSent(stack), "dockerfile");
});

test("an image is created with the port the wizard shows", () => {
  const args = repoApp({
    source: "docker-image",
    dockerImage: "nginx:1.27",
    buildsImage: false,
    usesGit: false,
    build: buildConfigFor({ methodAuto: true, port: 80 }),
  });
  const sent = buildCreateAppInput(args)?.build as { port: number };
  assert.equal(sent.port, 80);
});

test("an image typed without a tag is created with the port it declares", async (t) => {
  const args = repoApp({
    source: "docker-image",
    dockerImage: "nginx",
    buildsImage: false,
    usesGit: false,
  });
  const input = buildCreateAppInput(args)!;
  const answers = [{ status: "exists", port: 80 }, { status: "unknown" }];
  const asked = t.mock.method(globalThis, "fetch", async () =>
    Response.json(answers.shift()),
  );
  const portOf = (i: typeof input) => (i.build as { port: number }).port;
  assert.equal(portOf(await withImagePort(input)), 80);
  assert.match(String(asked.mock.calls[0].arguments[0]), /image=nginx$/);
  assert.equal(portOf(await withImagePort(input)), 3000, "unread keeps 3000");
});

test("an App Store app follows its release, until its compose is changed by hand", () => {
  const store = { templateSlug: "notes", variantSlug: "default", release: 2 };
  const fromStore = (compose: string) =>
    buildCreateAppInput(
      repoApp({
        source: "compose",
        isTemplate: true,
        useCompose: true,
        templateCompose: true,
        compose,
        template: {
          id: "notes",
          name: "Notes",
          description: "",
          alerts: [],
          logo: null,
          compose: "services: {}\n",
          store,
          env: [],
          expose: null,
          exposes: [],
          autoDomain: null,
          mounts: [],
        },
      }),
    )?.store;
  assert.deepEqual(fromStore("services: {}\n"), store);
  assert.equal(fromStore("services: {}\n# mine\n"), undefined);
});
