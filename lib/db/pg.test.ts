import { after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";

import { getPool } from "./pg";

const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message("Z", Buffer.from("I"));

// Just enough of Postgres to log in, answer every query and then shut down under its clients.
const sockets: Socket[] = [];
const server = createServer((socket) => {
  sockets.push(socket);
  let loggedIn = false;
  socket.on("error", () => {});
  socket.on("data", () => {
    const reply = loggedIn
      ? message("C", Buffer.from("SET\0"))
      : message("R", Buffer.alloc(4));
    loggedIn = true;
    socket.write(Buffer.concat([reply, READY]));
  });
});
const shutDown = () => {
  for (const s of sockets.splice(0))
    s.end(
      message(
        "E",
        Buffer.from(
          "SFATAL\0C57P01\0Mterminating connection due to administrator command\0\0",
        ),
      ),
    );
};

// Not `once` from node:events: that one listens for `error` too, which is what is under test.
const fired = (from: NodeJS.EventEmitter, event: string) =>
  new Promise((resolve) => from.once(event, resolve));

const url = process.env.DEPLO_DATABASE_URL;
after(() => {
  server.close();
  if (url === undefined) delete process.env.DEPLO_DATABASE_URL;
  else process.env.DEPLO_DATABASE_URL = url;
});

test("Postgres stopping under the pool is a warning, not an uncaught exception", async (t) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  process.env.DEPLO_DATABASE_URL = `postgres://u:p@127.0.0.1:${port}/d`;
  const warned = t.mock.method(console, "warn", () => {});
  const pool = getPool();

  await pool.query("select 1");
  const idle = fired(pool, "remove");
  shutDown();
  await idle;
  // A file run earlier in this worker may still be logging its own last words.
  assert.ok(
    warned.mock.calls.some((c) =>
      /database connection lost: terminating connection/.test(
        String(c.arguments[0]),
      ),
    ),
  );

  // Between two statements of a transaction the client is out of the pool, so the pool never hears of it.
  const client = await pool.connect();
  const ended = fired(client, "end");
  shutDown();
  await ended;
  client.release(true);
  await pool.end();
});
