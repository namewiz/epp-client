import assert from "node:assert/strict";
import { describe, test } from "node:test";
import EppClient from "../dist/index.js";

describe("Contact Commands", () => {
  describe("checkContact", () => {
    test("requires id parameter", async () => {
      const client = new EppClient({});
      const result = await client.checkContact({});
      assert.ok(result instanceof Error);
    });

    test("checks single contact", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        data: {
          "contact:chkData": {
            "contact:cd": { "contact:id": { _: "sh8013", $: { avail: "1" } } },
          },
        },
      });
      const result = await client.checkContact({ id: "sh8013" });
      assert.equal(result.id, "sh8013");
      assert.equal(result.available, true);
    });
  });

  describe("createContact", () => {
    test("requires all mandatory fields", async () => {
      const client = new EppClient({});
      const result = await client.createContact({ id: "sh8013" });
      assert.ok(result instanceof Error);
    });

    test("creates contact with full data", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.createContact({
        id: "sh8013",
        name: "John Doe",
        organisation: "Example Inc",
        addressLines: ["123 Main St"],
        city: "New York",
        state: "NY",
        postcode: "10001",
        country: "US",
        phone: "+1.2125551234",
        email: "john@example.com",
      });

      assert.match(sentXml, /<contact:id>sh8013<\/contact:id>/);
      assert.match(sentXml, /<contact:name>John Doe<\/contact:name>/);
      assert.match(sentXml, /<contact:email>john@example.com<\/contact:email>/);
    });
  });

  describe("infoContact", () => {
    test("retrieves contact information", async () => {
      const client = new EppClient({});
      client.sendCommand = async () => ({
        success: true,
        data: {
          "contact:infData": {
            "contact:id": "sh8013",
            "contact:postalInfo": {
              "contact:name": "John Doe",
              "contact:addr": {
                "contact:city": "New York",
                "contact:cc": "US",
              },
            },
            "contact:email": "john@example.com",
          },
        },
      });

      const result = await client.infoContact({ id: "sh8013" });
      assert.equal(result.id, "sh8013");
      assert.equal(result.name, "John Doe");
    });
  });

  describe("updateContact", () => {
    test("updates contact email", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.updateContact({
        id: "sh8013",
        change: { email: "new@example.com" },
      });
      assert.match(sentXml, /<contact:email>new@example.com<\/contact:email>/);
    });
  });

  describe("updateContact postal details", () => {
    const stored = {
      "contact:id": "sh8013",
      "contact:postalInfo": {
        $: { type: "int" },
        "contact:name": "John Doe",
        "contact:org": "Example Inc",
        "contact:addr": {
          "contact:street": ["123 Main St", "Floor 2"],
          "contact:city": "New York",
          "contact:sp": "NY",
          "contact:pc": "10001",
          "contact:cc": "US",
        },
      },
    };
    async function update(change, infData = stored) {
      const client = new EppClient({});
      const sent = [];
      client.sendCommand = async (xml) => {
        sent.push(xml);
        return { success: true, data: { "contact:infData": infData } };
      };
      await client.updateContact({ id: "sh8013", change });
      return sent;
    }

    test("a change to one field sends the whole block with the registry's type", async () => {
      for (const [change, expected] of [
        [{ postcode: "10002" }, /<contact:pc>10002</],
        [{ state: "NJ" }, /<contact:sp>NJ</],
        [{ name: "Jane Doe" }, /<contact:name>Jane Doe</],
      ]) {
        const [read, xml] = await update(change);
        assert.match(read, /<contact:info/);
        assert.match(xml, /<contact:postalInfo type="int">/);
        assert.match(xml, expected);
        assert.match(xml, /<contact:street>123 Main St<[^]*<contact:street>Floor 2<[^]*<contact:city>New York<[^]*<contact:cc>US</);
      }
    });

    test("an email change does not read the contact", async () => {
      const sent = await update({ email: "new@example.com" });
      assert.equal(sent.length, 1);
      assert.doesNotMatch(sent[0], /postalInfo/);
    });

    test("with two postal blocks, the first is read and updated", async () => {
      const loc = { $: { type: "loc" }, "contact:name": "Local" };
      const both = { ...stored, "contact:postalInfo": [stored["contact:postalInfo"], loc] };
      const [, xml] = await update({ city: "Boston" }, both);
      assert.match(xml, /type="int">[^]*<contact:name>John Doe<[^]*<contact:city>Boston</);
    });

    test("a contact that cannot be read is not changed", async () => {
      const client = new EppClient({});
      let calls = 0;
      client.sendCommand = async () => {
        calls += 1;
        return new Error("Object does not exist");
      };
      const result = await client.updateContact({ id: "sh8013", change: { city: "Boston" } });
      assert.match(result.message, /does not exist/);
      assert.equal(calls, 1);
    });
  });

  test("infoContact returns phone and fax extensions", async () => {
    const client = new EppClient({});
    client.sendCommand = async () => ({
      success: true,
      data: { "contact:infData": { "contact:voice": { _: "+1.2125551234", $: { x: "12" } }, "contact:fax": "+1.2125550000" } },
    });
    const info = await client.infoContact({ id: "sh8013" });
    assert.deepEqual(
      [info.phone, info.phoneExtension, info.fax, info.faxExtension],
      ["+1.2125551234", "12", "+1.2125550000", ""]
    );
  });

  test("a contact created without a transfer code gets a random one", async () => {
    const client = new EppClient({});
    const codes = [];
    client.sendCommand = async (xml) => {
      codes.push(/<contact:pw>(.*)<\/contact:pw>/.exec(xml)[1]);
      return { success: true };
    };
    const contact = { id: "sh8013", name: "J", city: "NY", country: "US", email: "j@example.com" };
    await client.createContact(contact);
    await client.createContact(contact);
    assert.match(codes[0], /^[\w-]{12}aA1!$/);
    assert.notEqual(codes[0], codes[1]);
  });

  describe("deleteContact", () => {
    test("deletes contact", async () => {
      const client = new EppClient({});
      let sentXml = "";
      client.sendCommand = async (xml) => {
        sentXml = xml;
        return { success: true };
      };

      await client.deleteContact({ id: "sh8013" });
      assert.match(sentXml, /<contact:delete/);
    });
  });
});
