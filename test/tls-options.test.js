import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EppClientConfig } from "../dist/index.js";

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";

describe("TLS options", () => {
  test("ca, cert and key are passed to tls.connect", () => {
    const options = new EppClientConfig({ host: "epp.example.test", ca: PEM, cert: PEM, key: PEM }).toTlsOptions();

    assert.equal(options.ca, PEM);
    assert.equal(options.cert, PEM);
    assert.equal(options.key, PEM);
  });

  test("they are left out when not set, so the system CA store applies", () => {
    const options = new EppClientConfig({ host: "epp.example.test" }).toTlsOptions();

    assert.equal("ca" in options, false);
    assert.equal("cert" in options, false);
    assert.equal("key" in options, false);
  });

  test("Buffers and arrays are accepted", () => {
    const ca = [Buffer.from(PEM), PEM];
    assert.deepEqual(new EppClientConfig({ host: "x", ca }).toTlsOptions().ca, ca);
  });

  test("clone keeps them and lets an override replace one", () => {
    const config = new EppClientConfig({ host: "x", ca: PEM, cert: PEM, key: PEM });
    const clone = config.clone({ ca: "other" });

    assert.equal(clone.ca, "other");
    assert.equal(clone.cert, PEM);
    assert.equal(clone.key, PEM);
  });

  test("cert without key, or key without cert, is a configuration error", () => {
    assert.match(new EppClientConfig({ host: "x", cert: PEM }).validate()?.message ?? "", /"cert" and "key" options must be given together/);
    assert.match(new EppClientConfig({ host: "x", key: PEM }).validate()?.message ?? "", /"cert" and "key" options must be given together/);
    assert.equal(new EppClientConfig({ host: "x", cert: PEM, key: PEM }).validate(), null);
  });

  test("rejectUnauthorized still defaults to false", () => {
    assert.equal(new EppClientConfig({ host: "x" }).toTlsOptions().rejectUnauthorized, false);
  });
});
