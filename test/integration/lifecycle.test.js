import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  connectWithGreeting,
  loggedInClient,
  newClient,
  ok,
  resetMock,
  skip,
} from "./helpers.js";

const clients = [];

async function client(username) {
  const c = await loggedInClient(username);
  clients.push(c);
  return c;
}

async function contact(c, id) {
  ok(await c.createContact({
    id,
    name: "Test Holder",
    addressLines: ["1 Example Street"],
    city: "Testville",
    country: "NL",
    email: "holder@example.test",
    authInfo: "Contact-Auth-1",
  }));
}

describe("session", { skip }, () => {
  beforeEach(resetMock);
  afterEach(async () => {
    for (const c of clients.splice(0)) {
      await c.disconnect();
    }
  });

  test("verifies the server certificate and reads the greeting", async () => {
    const c = newClient();
    clients.push(c);
    const greeting = await connectWithGreeting(c);

    assert.equal(greeting.type, "greeting");
    assert.ok(greeting.data.svID);
  });

  test("rejects the server when its CA is not trusted", async () => {
    const c = newClient({ ca: undefined });
    const error = await c.connect();

    assert.ok(error instanceof Error);
    assert.match(error.message, /certificate/i);
  });

  test("commands before login fail with 2002", async () => {
    const c = newClient();
    clients.push(c);
    await connectWithGreeting(c);

    const outcome = await c.checkDomain({ name: "early.example" });

    assert.ok(outcome instanceof Error);
    assert.equal(outcome.code, 2002);
  });

  test("hello returns a greeting after login", async () => {
    const c = await client();
    const greeting = ok(await c.hello());

    assert.equal(greeting.type, "greeting");
  });

  test("logout ends the session with 1500", async () => {
    const c = await client();
    const result = ok(await c.logout());

    assert.equal(result.resultCode, 1500);
  });
});

describe("domain lifecycle", { skip }, () => {
  beforeEach(resetMock);
  afterEach(async () => {
    for (const c of clients.splice(0)) {
      await c.disconnect();
    }
  });

  test("check, create, info, renew and delete", async () => {
    const c = await client();
    await contact(c, "holder-1");

    const before = ok(await c.checkDomain({ name: "lifecycle.example" }));
    assert.equal(before.availability, "unregistered");

    const created = ok(await c.createDomain({
      name: "lifecycle.example",
      period: 1,
      registrant: "holder-1",
      contacts: [{ type: "admin", id: "holder-1" }, { type: "tech", id: "holder-1" }],
      authPassword: "Domain-Auth-1",
    }));
    assert.equal(created.success, true);

    const after = ok(await c.checkDomain({ name: "lifecycle.example" }));
    assert.equal(after.availability, "registered");

    const info = ok(await c.infoDomain({ name: "lifecycle.example" }));
    assert.equal(info.name, "lifecycle.example");
    assert.equal(info.registrant, "holder-1");
    assert.ok(info.exDate, "info carries an expiry date");

    const renewed = ok(await c.renewDomain({
      name: "lifecycle.example",
      currentExpiryDate: info.exDate.slice(0, 10),
      period: 1,
    }));
    assert.ok(renewed.expiryDate > info.exDate, `${renewed.expiryDate} is after ${info.exDate}`);

    ok(await c.deleteDomain({ name: "lifecycle.example" }));
    const gone = ok(await c.checkDomain({ name: "lifecycle.example" }));
    assert.equal(gone.availability, "unregistered");
  });

  test("creating a domain twice fails with 2302", async () => {
    const c = await client();
    await contact(c, "holder-1");
    ok(await c.createDomain({ name: "twice.example", registrant: "holder-1" }));

    const outcome = await c.createDomain({ name: "twice.example", registrant: "holder-1" });

    assert.ok(outcome instanceof Error);
    assert.equal(outcome.code, 2302);
  });

  test("info on an unknown domain fails with 2303", async () => {
    const c = await client();
    const outcome = await c.infoDomain({ name: "missing.example" });

    assert.ok(outcome instanceof Error);
    assert.equal(outcome.code, 2303);
  });

  test("a transfer request is queued for the sponsor and can be approved", async () => {
    const sponsor = await client("registrar-a");
    await contact(sponsor, "holder-1");
    ok(await sponsor.createDomain({
      name: "moving.example",
      registrant: "holder-1",
      authPassword: "Move-Auth-1",
    }));

    const gaining = await client("registrar-b");
    const requested = ok(await gaining.transferDomain({ name: "moving.example", authInfo: "Move-Auth-1" }));
    assert.equal(requested.transferStatus, "pending");
    assert.equal(requested.requestingRegistrar, "registrar-b");

    const message = ok(await sponsor.pollRequest());
    assert.ok(message.count >= 1);
    assert.ok(message.messageId);
    ok(await sponsor.pollAck({ messageId: message.messageId }));

    ok(await sponsor.approveTransfer({ name: "moving.example" }));
    const info = ok(await gaining.infoDomain({ name: "moving.example" }));
    assert.equal(info.clID, "registrar-b");
  });
});

describe("contacts and hosts", { skip }, () => {
  beforeEach(resetMock);
  afterEach(async () => {
    for (const c of clients.splice(0)) {
      await c.disconnect();
    }
  });

  test("contact create, info, check and delete", async () => {
    const c = await client();
    await contact(c, "person-1");

    const info = ok(await c.infoContact({ id: "person-1" }));
    assert.equal(info.id, "person-1");
    assert.equal(info.name, "Test Holder");
    assert.equal(info.city, "Testville");

    const check = ok(await c.checkContact({ id: "person-1" }));
    assert.equal((Array.isArray(check) ? check[0] : check).available, false);

    ok(await c.deleteContact({ id: "person-1" }));
  });

  test("a subordinate host with glue: create and info", async () => {
    const c = await client();
    await contact(c, "holder-1");
    // RFC 5732: addresses belong to hosts under a domain in this registry.
    ok(await c.createDomain({ name: "hosts.example", registrant: "holder-1" }));
    ok(await c.createHost({ name: "ns1.hosts.example", addresses: [{ ip: "v4", address: "192.0.2.53" }] }));

    const info = ok(await c.infoHost({ name: "ns1.hosts.example" }));
    assert.equal(info.name, "ns1.hosts.example");
    assert.deepEqual(info.addresses, [{ ip: "v4", address: "192.0.2.53" }]);
  });

  test("glue on an external host is refused with 2306", async () => {
    const c = await client();
    const outcome = await c.createHost({ name: "ns1.elsewhere.example", addresses: [{ ip: "v4", address: "192.0.2.1" }] });

    assert.ok(outcome instanceof Error);
    assert.equal(outcome.code, 2306);
  });
});
