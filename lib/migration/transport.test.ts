import { test } from "node:test";
import assert from "node:assert/strict";

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import {
  __resetMigrationFetchForTest,
  __setMigrationFetchForTest,
  describeTransportError,
  PanelUnreachableError,
  panelSaid,
  sendRequest,
  type PanelIdentity,
} from "./transport";

const DOKPLOY: PanelIdentity = { name: "Dokploy", portHint: ":3000" };

const certFail = (baseUrl: string, code = "DEPTH_ZERO_SELF_SIGNED_CERT") =>
  describeTransportError(
    Object.assign(new TypeError("fetch failed"), { cause: { code } }),
    baseUrl,
    DOKPLOY,
  );

test("a Deplo is never sent to plain http: it answers on https alone", () => {
  const fail = (code: string) =>
    describeTransportError(
      Object.assign(new TypeError("fetch failed"), { cause: { code } }),
      "https://deplo.acme.com",
      { name: "Deplo" },
    );
  assert.match(fail("CERT_HAS_EXPIRED"), /valid certificate/);
  assert.match(fail("ECONNREFUSED"), /Check the address/);
  for (const code of ["CERT_HAS_EXPIRED", "ECONNREFUSED"])
    assert.doesNotMatch(fail(code), /http:\/\/|undefined/);
});

test("a hostname with an untrusted certificate is given the way out", () => {
  const onName = certFail("https://dokploy.acme.com");
  assert.match(onName, /DEPTH_ZERO_SELF_SIGNED_CERT/);
  assert.match(onName, /plain http address/);
  assert.match(onName, /http:\/\/dokploy\.acme\.com:3000/);
  assert.doesNotMatch(onName, /next step/);

  const expired = certFail("https://panel.acme.com:8443", "CERT_HAS_EXPIRED");
  assert.match(expired, /http:\/\/panel\.acme\.com:3000/);
  assert.match(
    certFail("https://coolify.acme.com", "SELF_SIGNED_CERT_IN_CHAIN"),
    /plain http address/,
  );
});

test("an https IP with a bad certificate keeps the wrong-field lecture", () => {
  const onIp = certFail("https://198.51.100.151");
  assert.match(onIp, /issued for the panel's NAME/);
  assert.match(onIp, /asked for at the next step/);
  assert.doesNotMatch(onIp, /plain http address/);

  assert.match(certFail("https://[2001:db8::1]"), /next step/);
});

test("an unparseable address still gets a sentence, not a broken URL", () => {
  const broken = certFail("not a url");
  assert.match(broken, /not one this machine trusts/);
  assert.doesNotMatch(broken, /http:\/\/:/);
});

async function withServer(
  fn: (base: string, hits: () => number) => Promise<void>,
): Promise<void> {
  let n = 0;
  const server = createServer((_req, res) => {
    n++;
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, () => n);
  } finally {
    server.close();
  }
}

test("someone who is not an instance admin never reaches a private address, even one that resolved public before", async () => {
  await withServer(async (base, hits) => {
    await assert.rejects(
      sendRequest(base, `${base}/x`, { method: "GET" }, DOKPLOY),
      PanelUnreachableError,
    );
    assert.equal(hits(), 0);
  });
});

test("a caller that names a private address on purpose reaches it", async () => {
  await withServer(async (base, hits) => {
    const res = await sendRequest(
      base,
      `${base}/x`,
      { method: "GET" },
      DOKPLOY,
      true,
    );
    assert.equal(await res.text(), "ok");
    assert.equal(hits(), 1);
  });
});

test("a cancelled request is not retried past the cancel", async () => {
  let calls = 0;
  __setMigrationFetchForTest(async () => {
    calls++;
    const e = new Error("reset");
    (e as { cause?: unknown }).cause = { code: "ECONNRESET" };
    throw e;
  });
  try {
    const ctl = new AbortController();
    ctl.abort();
    await assert.rejects(
      sendRequest(
        "https://p.test",
        "https://p.test/x",
        { signal: ctl.signal },
        DOKPLOY,
      ),
      /reset/,
    );
    assert.equal(calls, 1);
  } finally {
    __resetMigrationFetchForTest();
  }
});

test("what a panel answered is quoted in its words, not its JSON", () => {
  assert.equal(panelSaid('{"message":" Unauthorized "}'), "Unauthorized");
  assert.equal(panelSaid("Invalid API key\n"), "Invalid API key");
  assert.equal(panelSaid('{"code":7}'), '{"code":7}');
  assert.equal(panelSaid("null"), "null");
  assert.equal(panelSaid("<html>nginx</html>"), "");
});
