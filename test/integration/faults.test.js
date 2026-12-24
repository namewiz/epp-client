import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { loggedInClient, newClient, ok, resetMock, setFaults, skip } from "./helpers.js";

// The mock's fault profile applies to connections opened after it is set.
// A global malformed_frame corrupts the first response after login.

const clients = [];

async function client() {
  const c = await loggedInClient();
  clients.push(c);
  return c;
}

describe("wire faults", { skip }, () => {
  beforeEach(resetMock);
  afterEach(async () => {
    for (const c of clients.splice(0)) {
      await c.disconnect();
    }
    await resetMock();
  });

  test("responses written 3 bytes at a time are reassembled", async () => {
    await setFaults('split_writes: "3,1ms"\n');
    const c = await client();

    const result = ok(await c.checkDomain({ name: "pieces.example" }));

    assert.equal(result.availability, "unregistered");
  });

  const malformed = [
    // 00 00 00 00: before the fix the client spun forever here, freezing
    // the process and every timer in it.
    ["zero_length", /length header 0 is smaller than the 4-byte header/],
    // FF FF FF FF: refused at once instead of buffering 4 GiB.
    ["length_huge", /exceeds the maxFrameSize/],
    // EOF in the middle of the length header, or of the body.
    ["short_header", /closed|ECONNRESET|socket/i],
    ["truncate_close", /closed|ECONNRESET|socket/i],
  ];

  for (const [kind, message] of malformed) {
    test(`a ${kind} frame fails the command promptly`, async () => {
      await setFaults(`malformed_frame: ${kind}\n`);
      const c = await client();
      const started = Date.now();

      const outcome = await c.checkDomain({ name: "broken.example" });

      assert.ok(outcome instanceof Error, `got ${JSON.stringify(outcome)}`);
      assert.match(outcome.message, message);
      // Well under the 5 s command timeout set in helpers.js.
      assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
      assert.equal(c.isAlive(), false);
    });
  }

  test("a lower maxFrameSize applies to real frames: the greeting is refused", async () => {
    const c = newClient({ maxFrameSize: 64 });
    clients.push(c);
    const failure = new Promise((resolve) => c.once("error", resolve));

    ok(await c.connect());
    const error = await failure;

    assert.match(error.message, /exceeds the maxFrameSize of 64 bytes/);
    assert.equal(c.isAlive(), false);
  });
});
