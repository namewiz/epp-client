import assert from "node:assert/strict";
import { describe, test } from "node:test";
import EppClient, { EppClientConfig } from "../dist/index.js";

// RFC 5734 frame: a 4-byte big-endian length that counts itself, then the XML.
function frame(xml) {
  const payload = Buffer.from(xml, "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(payload.length + 4, 0);
  return Buffer.concat([header, payload]);
}

function header(length) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(length, 0);
  return buffer;
}

function response({ code = 1000, msg = "Command completed successfully", clTRID } = {}) {
  const trID = clTRID
    ? `<trID><clTRID>${clTRID}</clTRID><svTRID>SV-1</svTRID></trID>`
    : "<trID><svTRID>SV-1</svTRID></trID>";
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>' +
    '<epp xmlns="urn:ietf:params:xml:ns:epp-1.0"><response>' +
    `<result code="${code}"><msg>${msg}</msg></result>${trID}` +
    "</response></epp>"
  );
}

// Registers a pending command the way sendCommand does and returns its outcome.
function pending(client, transactionId) {
  return new Promise((resolve) => {
    client._pending.set(transactionId, resolve);
  });
}

// Resolves to "pending" if the promise has not settled within ms.
function within(promise, ms = 200) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve("pending"), ms)),
  ]);
}

describe("frame length validation", () => {
  for (const length of [0, 1, 2, 3]) {
    test(`a length header of ${length} fails pending commands instead of hanging`, async () => {
      const client = new EppClient({ host: "epp.example.test" });
      const outcome = pending(client, "tx-1");

      // Before the fix, a zero length looped forever without yielding, which
      // froze the whole process, timers included.
      await client._handleData(Buffer.concat([header(length), Buffer.from("<epp/>")]));

      const settled = await within(outcome);
      assert.ok(settled instanceof Error);
      assert.match(settled.message, /Invalid EPP frame: length header \d is smaller than the 4-byte header/);
      assert.equal(client._buffer.length, 0);
    });
  }

  test("a frame above maxFrameSize is refused as soon as its header arrives", async () => {
    const client = new EppClient({ host: "epp.example.test", maxFrameSize: 1024 });
    const outcome = pending(client, "tx-1");

    // Only the header is sent: the client must not wait for 2 KiB to arrive.
    await client._handleData(header(4 + 2048));

    const settled = await within(outcome);
    assert.ok(settled instanceof Error);
    assert.match(settled.message, /2048 bytes exceeds the maxFrameSize of 1024 bytes/);
  });

  test("a frame of exactly maxFrameSize is accepted", async () => {
    const xml = response({ clTRID: "tx-1" });
    const client = new EppClient({ host: "epp.example.test", maxFrameSize: Buffer.byteLength(xml) });
    const outcome = pending(client, "tx-1");

    await client._handleData(frame(xml));

    const settled = await within(outcome);
    assert.equal(settled.success, true);
    assert.equal(settled.resultCode, 1000);
  });

  test("the default limit is 16 MiB", () => {
    assert.equal(new EppClientConfig({ host: "x" }).maxFrameSize, 16 * 1024 * 1024);
  });

  test("maxFrameSize must be a positive integer", () => {
    for (const maxFrameSize of [0, -1, 1.5]) {
      const error = new EppClientConfig({ host: "x", maxFrameSize }).validate();
      assert.match(error?.message ?? "", /"maxFrameSize" option must be a positive integer/);
    }
  });
});

describe("frame reassembly", () => {
  test("a frame delivered one byte at a time is handled once", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const outcome = pending(client, "tx-1");
    const received = [];
    client.on("received", ({ xml }) => received.push(xml));

    for (const byte of frame(response({ clTRID: "tx-1" }))) {
      await client._handleData(Buffer.from([byte]));
    }

    const settled = await within(outcome);
    assert.equal(settled.success, true);
    assert.equal(received.length, 1);
  });

  test("two frames in one chunk are both handled", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const first = pending(client, "tx-1");
    const second = pending(client, "tx-2");

    await client._handleData(
      Buffer.concat([frame(response({ clTRID: "tx-1" })), frame(response({ clTRID: "tx-2" }))])
    );

    assert.equal((await within(first)).transactionId, "tx-1");
    assert.equal((await within(second)).transactionId, "tx-2");
  });

  test("frames arriving while one is being parsed keep their order", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const order = [];
    client.on("response", (normalized) => order.push(normalized.transactionId));

    // No await between the calls: the second chunk arrives while the first
    // frame is still being parsed, as two socket 'data' events would.
    const calls = ["a", "b", "c"].map((id) =>
      client._handleData(frame(response({ clTRID: `unmatched-${id}` })))
    );
    await Promise.all(calls);

    assert.deepEqual(order, ["unmatched-a", "unmatched-b", "unmatched-c"]);
  });
});

describe("error responses without a clTRID", () => {
  test("go to the only command in flight", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const outcome = pending(client, "tx-1");

    await client._handleData(frame(response({ code: 2001, msg: "Command syntax error" })));

    const settled = await within(outcome);
    assert.ok(settled instanceof Error);
    assert.equal(settled.code, 2001);
    assert.equal(settled.message, "Command syntax error");
    assert.equal(client._pending.size, 0);
  });

  test("are not guessed when several commands are in flight", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const first = pending(client, "tx-1");
    const second = pending(client, "tx-2");
    const responses = [];
    client.on("response", (normalized) => responses.push(normalized.resultCode));

    await client._handleData(frame(response({ code: 2001, msg: "Command syntax error" })));

    assert.equal(await within(first, 50), "pending");
    assert.equal(await within(second, 50), "pending");
    assert.deepEqual(responses, [2001]);
    assert.equal(client._pending.size, 2);
  });

  test("a successful response without a clTRID still settles nothing", async () => {
    const client = new EppClient({ host: "epp.example.test" });
    const outcome = pending(client, "tx-1");

    await client._handleData(frame(response({ code: 1000 })));

    assert.equal(await within(outcome, 50), "pending");
  });
});
