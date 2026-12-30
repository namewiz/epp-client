import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createServer } from "node:tls";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const epp = (body) => `<epp xmlns="urn:ietf:params:xml:ns:epp-1.0">${body}</epp>`;
const GREETING = epp("<greeting><svID>test</svID></greeting>");

/** Answers every command with success, and a domain check with "available". */
function reply(xml) {
  const id = /<clTRID>(.*?)<\/clTRID>/.exec(xml)?.[1] ?? "";
  const data = xml.includes("domain:check")
    ? `<resData><domain:chkData xmlns:domain="urn:ietf:params:xml:ns:domain-1.0"><domain:cd><domain:name avail="1">example.com</domain:name></domain:cd></domain:chkData></resData>`
    : "";
  return epp(
    `<response><result code="1000"><msg>OK</msg></result>${data}<trID><clTRID>${id}</clTRID><svTRID>1</svTRID></trID></response>`
  );
}

function send(socket, xml) {
  const body = Buffer.from(xml);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length + 4);
  socket.write(Buffer.concat([length, body]));
}

describe("epp-cli", () => {
  let dir;
  let server;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), "epp-cli-"));
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert],
      { stdio: "ignore" }
    );
    server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (socket) => {
      let buffer = Buffer.alloc(0);
      socket.on("error", () => {});
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 4 && buffer.length >= buffer.readUInt32BE(0)) {
          const length = buffer.readUInt32BE(0);
          send(socket, reply(buffer.subarray(4, length).toString()));
          buffer = buffer.subarray(length);
        }
      });
      send(socket, GREETING);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    // The port comes from the environment file, as in the README.
    writeFileSync(
      join(dir, ".env"),
      `EPP_HOST=127.0.0.1\nEPP_PORT=${server.address().port}\nEPP_USERNAME=user\nEPP_PASSWORD=pass\n`
    );
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true });
  });

  const run = (...args) =>
    new Promise((resolve) => {
      execFile(process.execPath, [CLI, ...args], { cwd: dir, env: {}, timeout: 10_000 }, (error, stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stdout, stderr })
      );
    });

  test("--json prints only the result, and EPP_PORT is used", async () => {
    const { code, stdout, stderr } = await run("--json", "check-domain", "example.com");
    assert.equal(code, 0, stderr);
    assert.deepEqual(JSON.parse(stdout), {
      domain: "example.com",
      available: true,
      status: "unregistered",
      reason: null,
    });
    assert.match(stderr, /Logged in successfully/);
  });

  test("--quiet prints nothing when the command works", async () => {
    assert.deepEqual(await run("--quiet", "check-domain", "example.com"), { code: 0, stdout: "", stderr: "" });
  });

  test("--port wins over EPP_PORT", async () => {
    const { code, stderr } = await run("--port", "1", "check-domain", "example.com");
    assert.equal(code, 1);
    assert.match(stderr, /Connection failed/);
  });

  test("-v and --version print the package version", async () => {
    for (const flag of ["-v", "--version"]) assert.equal((await run(flag)).stdout.trim(), version);
  });
});
