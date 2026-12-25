import { execFileSync } from "node:child_process";
import { sign, type KeyObject } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";

import { checksumsFile, signedPayload } from "@deplocloud/sdk/package";

const CLI = join(import.meta.dirname, "../../node_modules/.bin/deplo-ext");

export const UPTIME = {
  schemaVersion: 1,
  slug: "uptime",
  name: "Uptime",
  description: "Checks that apps answer.",
  version: "1.0.0",
  author: { name: "Acme Labs", url: "https://acme.example" },
  license: "MIT",
  compat: { apiVersion: "v1", deploMin: "0.1.0", deploMax: null },
  permissions: ["apps.list", "storage.write"],
  worker: { entry: "worker/index.mjs", runtime: "quickjs" },
};

/** A .depx built by the SDK's own `deplo-ext pack`, with a worker, the manifest given and any other files. */
export function packDepx(
  over: Partial<typeof UPTIME> & Record<string, unknown> = {},
  worker = "export default {};\n",
  files: Record<string, string> = {},
): Buffer {
  const m = { ...UPTIME, ...over };
  const dir = mkdtempSync(join(tmpdir(), "depx-"));
  try {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
    mkdirSync(join(dir, "worker"));
    writeFileSync(join(dir, "worker/index.mjs"), worker);
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    execFileSync(CLI, ["pack"], { cwd: dir, stdio: "pipe" });
    return readFileSync(join(dir, `${m.slug}-${m.version}.depx`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A stored zip of `files`, checksummed unless they bring their own: for packages `pack` refuses to build. */
export function zipDepx(files: Record<string, string | Uint8Array>): Buffer {
  const all = new Map(
    Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]),
  );
  if (!all.has("checksums.sha256"))
    all.set("checksums.sha256", Buffer.from(checksumsFile(all)));
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, data] of all) {
    const name = Buffer.from(path);
    const fields = (b: Buffer, at: number) => {
      b.writeUInt16LE(20, at);
      b.writeUInt32LE(crc32(data), at + 10);
      b.writeUInt32LE(data.length, at + 14);
      b.writeUInt32LE(data.length, at + 18);
      b.writeUInt16LE(name.length, at + 22);
    };
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    fields(lh, 4);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    fields(ch, 6);
    ch.writeUInt32LE(offset, 42);
    local.push(lh, name, data);
    central.push(ch, name);
    offset += lh.length + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(all.size, 8);
  end.writeUInt16LE(all.size, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

/** A package signed with `key`, as the image build does. */
export function signedDepx(
  key: KeyObject,
  over: Partial<typeof UPTIME> & Record<string, unknown> = {},
  worker = "export default {};\n",
  files: Record<string, string> = {},
): Buffer {
  const all = new Map(
    Object.entries({
      "manifest.json": JSON.stringify({ ...UPTIME, ...over }),
      "worker/index.mjs": worker,
      ...files,
    }).map(([k, v]) => [k, Buffer.from(v)]),
  );
  all.set("checksums.sha256", Buffer.from(checksumsFile(all)));
  all.set("signature.sig", sign(null, signedPayload(all), key));
  return zipDepx(Object.fromEntries(all));
}
