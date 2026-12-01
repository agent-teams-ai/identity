import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { brokerLoginFlow, provisionKeycloakBrokers } from "./provision-keycloak-brokers.js";
import type { BrokerProvisioning } from "./provision-keycloak-brokers.js";

const options = (adminBaseUrl: string): BrokerProvisioning => ({
  adminBaseUrl,
  realm: "test-realm",
  adminToken: "disposable-admin-token",
  firstBrokerLoginFlow: "reviewed-no-email-link",
  allowTestLoopback: true,
  credentials: {
    github: { clientId: "fixture-github", clientSecret: "secret-one" },
    gitlab: { clientId: "fixture-gitlab", clientSecret: "secret-two" },
  },
});

interface BrokerRecord {
  readonly alias: string;
  readonly providerId: string;
  readonly enabled: boolean;
  readonly trustEmail: boolean;
  readonly storeToken: boolean;
  readonly firstBrokerLoginFlowAlias: string;
  readonly config: Readonly<Record<string, string>>;
}

const restExecution = (
  value: unknown,
): value is { parentFlow: string; authenticator: string; requirement: string } =>
  typeof value === "object" &&
  value !== null &&
  "parentFlow" in value &&
  typeof value.parentFlow === "string" &&
  "authenticator" in value &&
  typeof value.authenticator === "string" &&
  "requirement" in value &&
  typeof value.requirement === "string";

async function fixture(
  unsafeFlow?: "empty" | "link" | "optional" | "configured" | "duplicate-email",
) {
  const created: BrokerRecord[] = [];
  const expected = brokerLoginFlow("reviewed-no-email-link");
  let flow: object | undefined;
  const executions: Record<string, unknown>[] = [];
  if (unsafeFlow !== undefined) {
    flow = { ...expected, id: "fixture-flow" };
    if (unsafeFlow !== "empty") {
      expected.authenticationExecutions.forEach((execution, index) => {
        executions.push({
          providerId: execution.authenticator,
          requirement: "REQUIRED",
          level: 0,
          index,
        });
      });
      const last = executions[1];
      assert.ok(last);
      if (unsafeFlow === "link") {
        last.providerId = "idp-auto-link";
      }
      if (unsafeFlow === "optional") {
        last.requirement = "ALTERNATIVE";
      }
      if (unsafeFlow === "configured") {
        last.authenticationConfig = "unexpected-config";
      }
    }
  }
  let rejectSecond = false;
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of request) {
        const value: unknown = chunk;
        if (!(value instanceof Uint8Array)) {
          throw new TypeError("Invalid request chunk");
        }
        chunks.push(value);
      }
      assert.equal(request.headers.authorization, "Bearer disposable-admin-token");
      if (request.url === "/admin/realms/test-realm") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ duplicateEmailsAllowed: unsafeFlow === "duplicate-email" }));
        return;
      }
      if (request.url === "/admin/realms/test-realm/authentication/flows") {
        if (request.method === "POST") {
          assert.equal(flow, undefined, "An existing flow is never overwritten");
          const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          assert.ok(typeof body === "object" && body !== null);
          flow = { ...body, id: "fixture-flow" };
          response.writeHead(201);
          response.end();
          return;
        }
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(flow === undefined ? [] : [flow]));
        return;
      }
      if (
        request.url === "/admin/realms/test-realm/authentication/executions" &&
        request.method === "POST"
      ) {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.ok(restExecution(body));
        assert.deepEqual(Object.keys(body).toSorted(), [
          "authenticator",
          "authenticatorFlow",
          "parentFlow",
          "priority",
          "requirement",
        ]);
        assert.equal(body.parentFlow, "fixture-flow");
        executions.push({
          providerId: body.authenticator,
          requirement: body.requirement,
          level: 0,
          index: executions.length,
        });
        response.writeHead(201);
        response.end();
        return;
      }
      if (
        request.url ===
        "/admin/realms/test-realm/authentication/flows/reviewed-no-email-link/executions"
      ) {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(executions));
        return;
      }
      const providerPath = "/admin/realms/test-realm/identity-provider/instances";
      if (request.url === providerPath && request.method === "GET") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(created));
        return;
      }
      if (request.url === providerPath && request.method === "POST") {
        const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        assert.ok(typeof value === "object" && value !== null && "alias" in value);
        if (value.alias === "gitlab" && rejectSecond) {
          response.writeHead(409);
          response.end();
          return;
        }
        created.push(value as BrokerRecord);
        response.writeHead(201);
        response.end();
        return;
      }
      response.writeHead(404);
      response.end();
    })().catch(() => {
      response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Fixture did not bind a TCP port");
  }
  return {
    created,
    executions,
    base: "http://127.0.0.1:" + address.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
    failSecond: () => {
      rejectSecond = true;
    },
  };
}

void test("Keycloak broker provisioning is disabled, explicit and rejects replay", async (t) => {
  const server = await fixture();
  t.after(server.close);
  assert.deepEqual(await provisionKeycloakBrokers(options(server.base)), ["github", "gitlab"]);
  assert.deepEqual(
    server.executions.map((entry) => [entry.providerId, entry.requirement]),
    [
      ["idp-review-profile", "REQUIRED"],
      ["idp-create-user-if-unique", "REQUIRED"],
    ],
  );
  assert.equal(server.created[0]?.config.githubJsonFormat, "true");
  assert.equal(server.created[1]?.config.defaultScope, "read_user openid");
  assert.deepEqual(
    server.created.map((value) => [
      value.alias,
      value.providerId,
      value.enabled,
      value.trustEmail,
      value.storeToken,
      value.firstBrokerLoginFlowAlias,
    ]),
    [
      ["github", "github", false, false, false, "reviewed-no-email-link"],
      ["gitlab", "gitlab", false, false, false, "reviewed-no-email-link"],
    ],
  );
  await assert.rejects(provisionKeycloakBrokers(options(server.base)), /Existing broker aliases/);
});

void test("unsafe or incomplete existing first-login flows cannot receive brokers", async (t) => {
  for (const state of ["empty", "link", "optional", "configured", "duplicate-email"] as const) {
    await t.test(state, async (subtest) => {
      const server = await fixture(state);
      subtest.after(server.close);
      await assert.rejects(
        provisionKeycloakBrokers(options(server.base)),
        /supported no-link flow|reject duplicate email/,
      );
      assert.equal(server.created.length, 0, "No provider is created for an unsafe flow");
    });
  }
});

void test("Google can be added alone without changing existing GitHub and GitLab brokers", async (t) => {
  const server = await fixture();
  t.after(server.close);
  await provisionKeycloakBrokers(options(server.base));
  const existing = JSON.stringify(server.created);
  const google = {
    ...options(server.base),
    credentials: { google: { clientId: "fixture-google", clientSecret: "secret-three" } },
  };
  assert.deepEqual(await provisionKeycloakBrokers(google), ["google"]);
  assert.equal(JSON.stringify(server.created.slice(0, 2)), existing);
  assert.deepEqual(server.created[2], {
    alias: "google",
    providerId: "google",
    enabled: false,
    trustEmail: false,
    storeToken: false,
    firstBrokerLoginFlowAlias: "reviewed-no-email-link",
    config: {
      clientId: "fixture-google",
      clientSecret: "secret-three",
      defaultScope: "openid email profile",
      issuer: "https://accounts.google.com",
      validateSignature: "true",
      useJwksUrl: "true",
      jwksUrl: "https://www.googleapis.com/oauth2/v3/certs",
      offlineAccess: "false",
    },
  });
  await assert.rejects(provisionKeycloakBrokers(google), /Existing broker aliases/);
});

void test("broker inputs reject unsafe URLs and absent credentials before any network request", async () => {
  const configuration = options("https://id.example.com");
  const missing: BrokerProvisioning = {
    ...configuration,
    credentials: {
      ...configuration.credentials,
      github: { clientId: "fixture-github", clientSecret: "" },
    },
  };
  await assert.rejects(
    provisionKeycloakBrokers(missing, () => {
      throw new Error("Network must not run");
    }),
    /Missing bounded github/,
  );
  await assert.rejects(
    provisionKeycloakBrokers(options("http://untrusted.example.com"), () => {
      throw new Error("Network must not run");
    }),
    /Invalid trusted/,
  );
  for (const credentials of [
    {},
    { unknown: { clientId: "unknown", clientSecret: "fixture-secret" } },
    { google: { clientId: "fixture-google", clientSecret: "" } },
  ]) {
    await assert.rejects(
      provisionKeycloakBrokers({ ...options("https://id.example.com"), credentials }, () => {
        throw new Error("Network must not run");
      }),
      /supported broker selection|Missing bounded google/,
    );
  }
});

void test("partial broker creation remains disabled and needs manual reconciliation", async (t) => {
  const server = await fixture();
  t.after(server.close);
  server.failSecond();
  await assert.rejects(provisionKeycloakBrokers(options(server.base)), /created disabled: github/);
  assert.equal(server.created.length, 1);
  assert.equal(server.created[0]?.enabled, false);
});
