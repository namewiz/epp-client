import assert from "node:assert/strict";
import { describe, test } from "node:test";
import EppClient from "../dist/index.js";

const host = process.env.EPP_HOST;

describe("Domain Commands", () => {
  describe("checkDomain", () => {
    test("checks domain availability", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        data: {
          "domain:chkData": {
            "domain:cd": {
              "domain:name": { _: "example.com", $: { avail: "1" } },
            },
          },
        },
      });
      const result = await client.checkDomain({ name: "example.com" });
      assert.equal(result.availability, "unregistered");
    });
  });

  describe("createDomain", () => {
    test("creates domain with minimal params", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.createDomain({ name: "example.com", registrant: "jd1234" });
      assert.match(sentXml, /<domain:name>example.com<\/domain:name>/);
      assert.match(sentXml, /<domain:registrant>jd1234<\/domain:registrant>/);
    });

    test("includes nameservers", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.createDomain({
        name: "example.com",
        registrant: "jd1234",
        nameservers: ["ns1.example.com", "ns2.example.com"],
      });
      assert.match(
        sentXml,
        /<domain:hostObj>ns1.example.com<\/domain:hostObj>/,
      );
    });

    test("omits secDNS extension when no dsData given", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.createDomain({ name: "example.com", registrant: "jd1234" });
      assert.doesNotMatch(sentXml, /secDNS/);
    });

    test("includes dsData in secDNS:create extension", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.createDomain({
        name: "example.com",
        registrant: "jd1234",
        dsData: [
          { keyTag: 12345, alg: 8, digestType: 2, digest: "49FD46E6C4B45C55D4AC" },
        ],
      });

      assert.match(sentXml, /<secDNS:create xmlns:secDNS="urn:ietf:params:xml:ns:secDNS-1.1">/);
      assert.match(sentXml, /<secDNS:keyTag>12345<\/secDNS:keyTag>/);
      assert.match(sentXml, /<secDNS:alg>8<\/secDNS:alg>/);
      assert.match(sentXml, /<secDNS:digestType>2<\/secDNS:digestType>/);
      assert.match(sentXml, /<secDNS:digest>49FD46E6C4B45C55D4AC<\/secDNS:digest>/);

      const createClose = sentXml.indexOf("</create>");
      const clTRID = sentXml.indexOf("<clTRID>");
      const extension = sentXml.indexOf("<extension>");
      assert.ok(createClose > -1 && extension > createClose);
      assert.ok(clTRID > -1 && clTRID > extension);
    });

    test("parses creData dates from response", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        resultCode: 1000,
        resultMessage: "Command completed successfully",
        data: {
          "domain:creData": {
            "domain:name": "example.com",
            "domain:crDate": "2026-01-01T00:00:00.0Z",
            "domain:exDate": "2027-01-01T00:00:00.0Z",
          },
        },
      });

      const result = await client.createDomain({ name: "example.com", registrant: "jd1234" });
      assert.equal(result.success, true);
      assert.equal(result.resultCode, 1000);
      assert.equal(result.name, "example.com");
      assert.equal(result.creationDate, "2026-01-01T00:00:00.0Z");
      assert.equal(result.expiryDate, "2027-01-01T00:00:00.0Z");
    });

    test("returns null dates when creData is absent", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({ success: true });

      const result = await client.createDomain({ name: "example.com", registrant: "jd1234" });
      assert.equal(result.name, "example.com");
      assert.equal(result.creationDate, null);
      assert.equal(result.expiryDate, null);
    });

    test("propagates command errors", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => new Error("Object exists");

      const result = await client.createDomain({ name: "example.com", registrant: "jd1234" });
      assert.ok(result instanceof Error);
      assert.equal(result.message, "Object exists");
    });
  });

  describe("infoDomain", () => {
    test("retrieves domain info", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        data: {
          "domain:infData": {
            "domain:name": "example.com",
            "domain:registrant": "jd1234",
            "domain:ns": { "domain:hostObj": ["ns1.example.com"] },
            "domain:clID": "RegistrarA",
            "domain:crDate": "2023-01-01T00:00:00Z",
          },
        },
      });

      const result = await client.infoDomain({ name: "example.com" });
      assert.equal(result.name, "example.com");
      assert.equal(result.registrant, "jd1234");
      assert.equal(result.authInfo, "");
      assert.deepEqual(result.dsData, []);
    });

    test("parses the transfer code, and dsData from the secDNS:infData extension", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        data: {
          "domain:infData": {
            "domain:name": "example.com",
            "domain:registrant": "jd1234",
            "domain:authInfo": { "domain:pw": "transfer-code" },
          },
        },
        extension: {
          "secDNS:infData": {
            "secDNS:dsData": {
              "secDNS:keyTag": "12345",
              "secDNS:alg": "8",
              "secDNS:digestType": "2",
              "secDNS:digest": "49FD46E6C4B45C55D4AC",
            },
          },
        },
      });

      const result = await client.infoDomain({ name: "example.com" });
      assert.deepEqual(result.dsData, [
        { keyTag: 12345, alg: 8, digestType: 2, digest: "49FD46E6C4B45C55D4AC" },
      ]);
      assert.equal(result.authInfo, "transfer-code");
    });
  });

  describe("updateDomain", () => {
    test("adds and removes nameservers", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateDomain({
        name: "example.com",
        add: { nameservers: ["ns3.example.com"] },
        remove: { nameservers: ["ns1.example.com"] },
      });

      assert.match(sentXml, /<domain:add>/);
      assert.match(sentXml, /<domain:rem>/);
    });

    test("adds dsData via secDNS:update add", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateDomain({
        name: "example.com",
        add: {
          dsData: [
            { keyTag: 12345, alg: 8, digestType: 2, digest: "49FD46E6C4B45C55D4AC" },
          ],
        },
      });

      assert.match(sentXml, /<secDNS:update xmlns:secDNS="urn:ietf:params:xml:ns:secDNS-1.1">/);
      assert.match(sentXml, /<secDNS:add>[\s\S]*<secDNS:keyTag>12345<\/secDNS:keyTag>[\s\S]*<\/secDNS:add>/);
    });

    test("removes dsData via secDNS:update rem", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateDomain({
        name: "example.com",
        remove: {
          dsData: [
            { keyTag: 12345, alg: 8, digestType: 2, digest: "49FD46E6C4B45C55D4AC" },
          ],
        },
      });

      assert.match(sentXml, /<secDNS:rem>[\s\S]*<secDNS:keyTag>12345<\/secDNS:keyTag>[\s\S]*<\/secDNS:rem>/);
    });

    test("removes all dsData via secDNS:all", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateDomain({
        name: "example.com",
        remove: { dsDataAll: true },
      });

      assert.match(sentXml, /<secDNS:rem>\s*<secDNS:all>true<\/secDNS:all>\s*<\/secDNS:rem>/);
      assert.match(sentXml, /<domain:chg\s*\/>/);
    });

    test("omits secDNS extension when no dsData given", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateDomain({
        name: "example.com",
        add: { nameservers: ["ns3.example.com"] },
      });

      assert.doesNotMatch(sentXml, /secDNS/);
    });
  });

  describe("deleteDomain", () => {
    test("deletes domain", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.deleteDomain({ name: "example.com" });
      assert.match(sentXml, /<domain:delete/);
    });
  });

  describe("renewDomain", () => {
    test("renews domain", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.renewDomain({
        name: "example.com",
        currentExpiryDate: "2024-01-01",
        period: 1,
      });

      assert.match(sentXml, /<domain:renew/);
      assert.match(
        sentXml,
        /<domain:curExpDate>2024-01-01<\/domain:curExpDate>/,
      );
    });
  });

  describe("updateNameservers", () => {
    test("calculates add/remove correctly", async () => {
      const client = new EppClient({});
      client.infoDomain = async () => ({
        success: true,
        nameservers: ["ns1.example.com", "ns2.example.com"],
      });

      let updateArgs;
      client.updateDomain = async (args) => {
        updateArgs = args;
        return { success: true };
      };

      await client.updateNameservers({
        name: "example.com",
        nameservers: ["ns1.example.com", "ns3.example.com"],
      });

      assert.deepEqual(updateArgs.add.nameservers, ["ns3.example.com"]);
      assert.deepEqual(updateArgs.remove.nameservers, ["ns2.example.com"]);
    });
  });

  describe("updateAutoRenew", () => {
    test("enables auto-renew", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateAutoRenew({ name: "example.com", autoRenew: true });
      assert.match(sentXml, /<domain:rem>/);
      assert.match(sentXml, /clientRenewProhibited/);
    });
  });

  test("infoDomain returns grace period statuses", async () => {
    const client = new EppClient({});
    const answer = (extension) => async () => ({
      success: true,
      data: { "domain:infData": { "domain:name": "example.com" } },
      extension,
    });
    client.sendCommand = answer({ "rgp:infData": { "rgp:rgpStatus": { $: { s: "redemptionPeriod" } } } });
    assert.deepEqual((await client.infoDomain({ name: "example.com" })).rgpStatus, ["redemptionPeriod"]);
    client.sendCommand = answer(undefined);
    assert.deepEqual((await client.infoDomain({ name: "example.com" })).rgpStatus, []);
  });

  test("a domain created without a transfer code gets a random one", async () => {
    const client = new EppClient({});
    const codes = [];
    client.sendCommand = async (xml) => {
      codes.push(/<domain:pw>(.*)<\/domain:pw>/.exec(xml)[1]);
      return { success: true };
    };
    const domain = { name: "example.com", registrant: "sh8013" };
    await client.createDomain(domain);
    await client.createDomain(domain);
    await client.createDomain({ ...domain, authPassword: "my-own-code" });
    assert.match(codes[0], /^[\w-]{12}aA1!$/);
    assert.notEqual(codes[0], codes[1]);
    assert.equal(codes[2], "my-own-code");
  });
});
