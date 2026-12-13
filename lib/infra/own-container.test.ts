import assert from "node:assert/strict";
import { hostname } from "node:os";
import { describe, it } from "node:test";

import { ownContainerHint } from "./own-container";

const id = "f01e163432abc4e043d3c54fa49635d56fd4887f1ead9cf029f514e033b648cc";

describe("ownContainerHint", () => {
  it("names the container by the id behind its /etc/hostname", () => {
    const mountinfo = [
      "1429 1 0:52 / / rw,relatime - overlay overlay rw",
      `1493 1429 254:3 /var/lib/docker/containers/${id}/hostname /etc/hostname rw,relatime - ext4 /dev/vda3 rw`,
    ].join("\n");
    assert.equal(ownContainerHint(mountinfo), id);
  });

  it("ignores a container's shm mount seen from the host", () => {
    const mountinfo = `60 25 0:50 / /var/lib/docker/containers/${id}/mounts/shm rw - tmpfs shm rw`;
    assert.equal(ownContainerHint(mountinfo), hostname());
  });

  it("falls back to the hostname outside a container", () => {
    assert.equal(ownContainerHint(""), hostname());
  });
});
