// Shared setup for the integration tests against the epp-test mock server.
// test/integration/mock.sh up prints the environment these read.
import { readFileSync } from "node:fs";
import EppClient from "../../dist/index.js";

const env = process.env;

export const mock = {
  host: env.EPP_MOCK_HOST,
  port: Number(env.EPP_MOCK_PORT || 7700),
  adminUrl: env.EPP_MOCK_ADMIN_URL,
  adminToken: env.EPP_MOCK_ADMIN_TOKEN,
  caFile: env.EPP_MOCK_CA_FILE,
};

// Without a running mock every integration test is skipped, so a plain
// `node --test test/integration/` stays green.
export const skip = mock.host && mock.adminUrl && mock.caFile
  ? false
  : "set EPP_MOCK_HOST, EPP_MOCK_ADMIN_URL and EPP_MOCK_CA_FILE (eval \"$(test/integration/mock.sh up)\")";

async function admin(method, path, { body, contentType } = {}) {
  const response = await fetch(`${mock.adminUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${mock.adminToken}`,
      ...(contentType && { "Content-Type": contentType }),
    },
    body,
  });
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  }
  return response;
}

// Empties the mock's registry and clears any fault profile.
export async function resetMock() {
  await admin("DELETE", "/faults");
  await admin("POST", "/reset");
}

// Replaces the fault profile; it applies to connections opened afterwards.
export async function setFaults(yaml) {
  await admin("PUT", "/faults", { body: yaml, contentType: "application/yaml" });
}

export async function registryState() {
  return (await admin("GET", "/state")).json();
}

// A client that verifies the mock's certificate against the CA it generated.
export function newClient(options = {}) {
  return new EppClient({
    host: mock.host,
    port: mock.port,
    rejectUnauthorized: true,
    ca: readFileSync(mock.caFile),
    defaultTimeout: 5000,
    ...options,
  });
}

// Waits for the greeting, which the server sends right after the handshake.
export async function connectWithGreeting(client) {
  const greeting = new Promise((resolve) => client.once("greeting", resolve));
  const error = await client.connect();
  if (error) {
    throw error;
  }
  return greeting;
}

export async function loggedInClient(username = "registrar-a", options = {}) {
  const client = newClient(options);
  await connectWithGreeting(client);
  const result = await client.login({ username, password: "secret" });
  if (result instanceof Error) {
    throw result;
  }
  return client;
}

export function ok(outcome) {
  if (outcome instanceof Error) {
    throw outcome;
  }
  return outcome;
}
