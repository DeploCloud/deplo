import { test } from "node:test";
import assert from "node:assert/strict";

import { assertCustomImage, cleanDatabaseName } from "./validate";
import { sniffArtifact } from "../../backups/artifact-sniff";
import { deploImageMessage } from "../../deploy/deplo-image";
import { UserError, userError } from "../../i18n/user-error";
import { runWithLocale } from "../../i18n/request-locale";

test("a database refusal reads in the panel's language and keeps English as its message", async () => {
  await runWithLocale("it", async () => {
    assert.throws(() => cleanDatabaseName(" "), {
      message: "Database name is required.",
      localized: "Il nome del database è obbligatorio.",
    });
    await assert.rejects(
      sniffArtifact(Buffer.alloc(0), { kind: "app", recoveryKey: "" }),
      (e: unknown) => {
        assert.ok(e instanceof UserError);
        assert.equal(e.message, "That file is empty.");
        assert.equal(e.localized, "Il file è vuoto.");
        return true;
      },
    );
  });
});

test("a database image under deplo/ is refused, and not told to build from source", () => {
  assert.throws(() => assertCustomImage("deplo/x:1"), {
    message:
      "This database uses `deplo/x:1`, a name under `deplo/`, where Deplo keeps the images it builds for apps on this server. Use an image from a registry instead.",
  });
  // lib/deploy still words this one in English: the keyed copy must say the same.
  assert.equal(
    userError("databases.image.deploVariable", { image: "$X" }).message,
    deploImageMessage("$X", "unknown", "This database"),
  );
});
