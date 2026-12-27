import { test } from "node:test";
import assert from "node:assert/strict";

import {
  appCheckoutFolders,
  appMoveLeftBehind,
} from "./project-backup-descriptor";
import type { App } from "../types/app";

const app = (patch: Partial<App>): App =>
  ({
    source: "github",
    repo: { provider: "github", url: "u", repo: "o/r", branch: "main" },
    dockerImage: null,
    compose: null,
    volumes: null,
    ...patch,
  }) as App;

test("the repository folders a source-built stack writes are the ones its move carries", () => {
  const compose = `services:\n  app:\n    build: ./app\n    volumes: ["./data:/data", "./conf:/etc/x:ro", "cache:/c"]\n  job:\n    image: busybox\n    volumes: ["./data:/in"]\nvolumes:\n  cache: {}\n`;
  assert.deepEqual(appCheckoutFolders(app({ compose })), ["data"]);
  assert.deepEqual(appMoveLeftBehind(app({ compose }), ""), []);
  // A pasted stack keeps those folders in its Files, which a move copies on their own.
  assert.deepEqual(
    appCheckoutFolders(app({ source: "compose", repo: null, compose })),
    [],
  );
});
