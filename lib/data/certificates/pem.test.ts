import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACME_CERT,
  ACME_ENCRYPTED_KEY,
  ACME_KEY,
  CHAIN_CERT,
  CHAIN_KEY,
  RSA_CERT,
  RSA_PKCS1_KEY,
  SHOP_WILDCARD_CERT,
  SHOP_WILDCARD_KEY,
} from "./certificate-test-fixtures";
import {
  certificateCovers,
  describeCertificate,
  parseCertificate,
  supersedes,
} from "./pem";
import { inUseError, type ServedDomain } from "./uses";
import { UserError } from "../../i18n/user-error";
import { runWithLocale } from "../../i18n/request-locale";

const EXPIRED_CERT = `-----BEGIN CERTIFICATE-----
MIIBUzCB+qADAgECAhRDIofID39QZMDaAdO2ofApxdjFsTAKBggqhkjOPQQDAjAa
MRgwFgYDVQQDDA9vbGQuZXhhbXBsZS5jb20wHhcNMjAwMTAxMDAwMDAwWhcNMjEw
MTAxMDAwMDAwWjAaMRgwFgYDVQQDDA9vbGQuZXhhbXBsZS5jb20wWTATBgcqhkjO
PQIBBggqhkjOPQMBBwNCAAS+lty0UFeBFO9BldjTUuSfEwuZG6sll4GfChyW2QEm
Ep74+Wi/LMUrzpNQDEMeggbOT15UeGm/axqydPrOmv0Dox4wHDAaBgNVHREEEzAR
gg9vbGQuZXhhbXBsZS5jb20wCgYIKoZIzj0EAwIDSAAwRQIhANyJqVHG8BQZRf2g
u+VB3KFI+fvsV7kZXbhULHEw+N17AiAtBJWNZdGvXnZJiSalG/D9+uWKGuVp1eHZ
HhdWup/Vew==
-----END CERTIFICATE-----
`;

const EXPIRED_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgXYHV3D/6ud6nhQRS
ChTi+w3ddLP2XeMxxpMtCrVWK6WhRANCAAS+lty0UFeBFO9BldjTUuSfEwuZG6sl
l4GfChyW2QEmEp74+Wi/LMUrzpNQDEMeggbOT15UeGm/axqydPrOmv0D
-----END PRIVATE KEY-----
`;

const FUTURE_CERT = `-----BEGIN CERTIFICATE-----
MIIBmTCCAT6gAwIBAgIUIRZbAioso09iPv7EXn20HiCadwowCgYIKoZIzj0EAwIw
GDEWMBQGA1UEAwwNZGVwbG8tdGVzdC1jYTAeFw0yNzAxMDEwMDAwMDBaFw0yODAx
MDEwMDAwMDBaMB0xGzAZBgNVBAMMEmZ1dHVyZS5leGFtcGxlLmNvbTBZMBMGByqG
SM49AgEGCCqGSM49AwEHA0IABLzPwJRrbcXLhqlIR9v6o+IH4aAnSzNLZl0jz0KP
r/OYdsotpopmhNxAOKXi6kZWqv7CaFupSrkpWW4y7GxEAnCjYTBfMB0GA1UdEQQW
MBSCEmZ1dHVyZS5leGFtcGxlLmNvbTAdBgNVHQ4EFgQUTobxJt/M7SIHV7JRSC+A
ZbbnNwswHwYDVR0jBBgwFoAU4EukX9taWXq3t2IT1ZmVxleVSiQwCgYIKoZIzj0E
AwIDSQAwRgIhANbKBXLJKR+45vYzxaL0N6MQJ7Vj15zWEYoDGP1UtGMjAiEA9v9i
JEcNxl+xD9BuOr5JRwNKhKcih1/Ng5OQNWrDfmo=
-----END CERTIFICATE-----
`;

const FUTURE_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgXz6IQfzS+WcP9jDr
a/v4Jg6ha70B5JvVYY8XOWpiPMWhRANCAAS8z8CUa23Fy4apSEfb+qPiB+GgJ0sz
S2ZdI89Cj6/zmHbKLaaKZoTcQDil4upGVqr+wmhbqUq5KVluMuxsRAJw
-----END PRIVATE KEY-----
`;

test("a valid pair is read back with its names and dates", () => {
  const pair = parseCertificate({ certPem: ACME_CERT, keyPem: ACME_KEY });
  const info = describeCertificate(pair.certPem);
  assert.deepEqual(info.domains, ["acme.example.com", "www.acme.example.com"]);
  assert.equal(info.subject, "acme.example.com");
  assert.equal(info.expired, false);
  assert.match(info.fingerprint, /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
});

test("a certificate and key that do not belong together are refused", () => {
  assert.throws(
    () => parseCertificate({ certPem: ACME_CERT, keyPem: SHOP_WILDCARD_KEY }),
    /does not belong/i,
  );
});

test("garbage is named as garbage", () => {
  assert.throws(
    () => parseCertificate({ certPem: "hello", keyPem: ACME_KEY }),
    /not a certificate/i,
  );
  assert.throws(
    () => parseCertificate({ certPem: ACME_CERT, keyPem: "hello" }),
    /could not read that private key/i,
  );
});

test("an expired certificate is refused, and so is one dated in the future", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-01") });
  assert.throws(
    () => parseCertificate({ certPem: EXPIRED_CERT, keyPem: EXPIRED_KEY }),
    /expired on 2021-01-01/i,
  );
  assert.throws(
    () => parseCertificate({ certPem: FUTURE_CERT, keyPem: FUTURE_KEY }),
    /not valid until 2027-01-01/i,
  );
});

test("a chain pasted upside down says so, instead of blaming the key", () => {
  assert.throws(
    () =>
      parseCertificate({
        certPem: `${EXPIRED_CERT}${ACME_CERT}`,
        keyPem: ACME_KEY,
      }),
    /upside down/i,
  );
});

test("a wildcard covers one label below its zone, and the zone only when named", () => {
  const names = describeCertificate(SHOP_WILDCARD_CERT).domains;
  assert.equal(certificateCovers(names, "blog.shop.example.com"), true);
  assert.equal(certificateCovers(names, "shop.example.com"), true);
  assert.equal(certificateCovers(names, "a.b.shop.example.com"), false);
  assert.equal(certificateCovers(names, "example.com"), false);
});

test("supersedes: a certificate replaces one whose every domain it covers", () => {
  assert.equal(supersedes(new Set(["a.com"]), ["a.com"]), true);
  assert.equal(supersedes(new Set(["a.com", "b.com"]), ["a.com"]), true);
  assert.equal(supersedes(new Set(["a.com"]), ["a.com", "b.com"]), false);
  assert.equal(supersedes(new Set(["a.com"]), ["z.com"]), false);
  assert.equal(supersedes(new Set(["a.com"]), []), false);
});

test("the formats a provider hands out are all read: RSA in PKCS#1, a full chain, Windows line endings", () => {
  const rsa = parseCertificate({ certPem: RSA_CERT, keyPem: RSA_PKCS1_KEY });
  assert.deepEqual(describeCertificate(rsa.certPem).domains, [
    "rsa.example.com",
  ]);

  const chain = parseCertificate({ certPem: CHAIN_CERT, keyPem: CHAIN_KEY });
  const info = describeCertificate(chain.certPem);
  assert.equal(info.subject, "chain.example.com");
  assert.equal(info.issuer, "Acme Test CA");
  // The intermediates travel with it: browsers need them.
  assert.equal(chain.certPem.match(/BEGIN CERTIFICATE/g)?.length, 2);

  const crlf = (pem: string) => pem.replace(/\n/g, "\r\n");
  const windows = parseCertificate({
    certPem: crlf(ACME_CERT),
    keyPem: crlf(ACME_KEY),
  });
  assert.ok(!windows.certPem.includes("\r") && !windows.keyPem.includes("\r"));
  assert.deepEqual(describeCertificate(windows.certPem).domains, [
    "acme.example.com",
    "www.acme.example.com",
  ]);
});

test("a key with a passphrase is refused with the way out, not a crash", () => {
  assert.throws(
    () => parseCertificate({ certPem: ACME_CERT, keyPem: ACME_ENCRYPTED_KEY }),
    /remove its passphrase/i,
  );
});

test("a host is matched whatever its case or a stray space", () => {
  const names = describeCertificate(SHOP_WILDCARD_CERT).domains;
  assert.equal(certificateCovers(names, " BLOG.Shop.Example.com "), true);
});

test("a certificate refusal reads in the panel's language and keeps English as its message", () => {
  runWithLocale("it", () => {
    assert.throws(() => parseCertificate({ certPem: "nope", keyPem: "" }), {
      message:
        "That is not a certificate. Paste the PEM text, starting with -----BEGIN CERTIFICATE-----",
      localized:
        "Questo non è un certificato. Incolla il testo PEM, che inizia con -----BEGIN CERTIFICATE-----",
    });
    const lost = Array.from(
      { length: 12 },
      (_, i) => ({ name: `d${i}.acme.com`, teamName: "Acme" }) as ServedDomain,
    );
    const names = lost
      .slice(0, 10)
      .map((d) => `${d.name} (Acme)`)
      .join(", ");
    const e = inUseError(lost, "delete");
    assert.ok(e instanceof UserError);
    assert.equal(
      e.message,
      `That certificate cannot be deleted: these domains still use it: ${names} and 2 more. Switch them to another certificate first.`,
    );
    assert.equal(
      e.localized,
      `Quel certificato non si può eliminare - questi domini lo usano ancora: ${names} e altri 2. Passali prima a un altro certificato.`,
    );
    assert.equal(
      inUseError(lost.slice(0, 1), "share").message,
      "Those teams cannot lose it yet: these domains still use it: d0.acme.com (Acme). Switch them to another certificate first.",
    );
  });
});
