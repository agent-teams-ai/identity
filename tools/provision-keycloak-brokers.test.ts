import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { inspect } from "node:util";
import { keycloakVerificationLink, startKeycloakEmailFixture } from "./keycloak-email-fixture.js";
import { brokerLoginFlow, provisionKeycloakBrokers } from "./provision-keycloak-brokers.js";
import type { BrokerProvisioning } from "./provision-keycloak-brokers.js";

/**
 * provision-keycloak-brokers.test.ts checks broker configuration, local OAuth mail
 * custody and the source-owned user-profile policy. Disposable servers inspect
 * actual requests, so disabled creation, no-link flow shape and rejection before
 * unsafe network effects remain observable at the existing provisioning seam.
 */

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

async function smtpConversation(port: number, chunks: readonly string[]): Promise<string> {
  const socket = connect(port, "127.0.0.1");
  socket.setTimeout(5_000, () => {
    socket.destroy(new Error("TEST SMTP conversation timed out"));
  });
  socket.once("connect", () => {
    for (const chunk of chunks) {
      socket.write(chunk);
    }
  });
  const responses: Uint8Array[] = [];
  for await (const chunk of socket) {
    const value: unknown = chunk;
    assert.ok(value instanceof Uint8Array);
    responses.push(value);
  }
  return Buffer.concat(responses).toString("utf8");
}

void test("Keycloak TEST mail capture accepts one bounded local envelope", async (t) => {
  const mail = await startKeycloakEmailFixture("verify-email@example.test");
  t.after(mail.close);
  const response = await smtpConversation(mail.port, [
    "EHLO localhost\r",
    "\nMAIL FROM:<identity-test@example.test>\r\nRCPT TO:<verify-email@example.test>\r\nDATA\r\n",
    "Subject: Verify email\r\n\r\n..dot-stuffed\r\n",
    ".\r\nMAIL FROM:<identity-test@example.test>\r\nRCPT TO:<verify-email@example.test>\r\nDATA\r\nQUIT\r\n",
  ]);
  assert.equal(mail.message(), "Subject: Verify email\r\n\r\n.dot-stuffed");
  assert.equal(response.match(/250 Message accepted/gu)?.length, 1);
  assert.match(response, /550 Outside the single-message TEST envelope/u);
  await mail.close();
  assert.throws(mail.message, /delivered one verification message/u);
});

void test("Keycloak TEST mail capture rejects other recipients and closes partial clients", async () => {
  const mail = await startKeycloakEmailFixture("verify-email@example.test");
  try {
    const response = await smtpConversation(mail.port, [
      "EHLO localhost\r\nMAIL FROM:<identity-test@example.test>\r\nRCPT TO:<other@example.test>\r\nDATA\r\nQUIT\r\n",
    ]);
    assert.doesNotMatch(response, /354 /u);
    assert.throws(mail.message, /delivered one verification message/u);
    await smtpConversation(mail.port, ["x".repeat(65_537)]);
    assert.throws(mail.message, /delivered one verification message/u);
    const pending = connect(mail.port, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      pending.once("error", reject);
      pending.once("data", () => {
        pending.write("EHLO unfinished");
        resolve();
      });
    });
    const closed = new Promise<void>((resolve) => {
      pending.once("close", resolve);
    });
    await mail.close();
    await closed;
    assert.equal(pending.destroyed, true);
  } finally {
    await mail.close();
  }
});

void test("Keycloak verification link keeps signed query bytes across MIME encodings", () => {
  const issuer = new URL("http://127.0.0.1:18080/realms/identity-test");
  const link =
    issuer.href + "/login-actions/action-token?key=abcdef&client_id=gettok-test-bff&tab_id=abcdef";
  for (const encoding of ["7bit", "quoted-printable", "base64"]) {
    const body =
      encoding === "quoted-printable"
        ? link.replaceAll("=", "=3D").replace("&client_id", "=\r\n&client_id")
        : encoding === "base64"
          ? Buffer.from(link).toString("base64")
          : link;
    const message =
      "Content-Type: multipart/alternative; boundary=fixture\r\n\r\n--fixture\r\n" +
      "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: " +
      encoding +
      "\r\n\r\n" +
      body +
      "\r\n--fixture--\r\n";
    assert.equal(keycloakVerificationLink(message, issuer).href, link);
    assert.throws(() =>
      keycloakVerificationLink(message, new URL("http://127.0.0.1:18081/realms/identity-test")),
    );
  }
});

void test("rejected Keycloak mail links cannot disclose URL credentials or fragments", () => {
  const issuer = new URL("http://127.0.0.1:18080/realms/identity-test");
  const link =
    issuer.href +
    "/login-actions/action-token?key=test-action&client_id=gettok-test-bff&tab_id=test-tab";
  for (const invalid of [
    link.replace("127.0.0.1", "private-user-marker:private-password-marker@127.0.0.1"),
    link + "#private-fragment-marker",
  ]) {
    assert.throws(
      () => keycloakVerificationLink("Content-Type: text/plain\r\n\r\n" + invalid, issuer),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.doesNotMatch(inspect(error), /private-(?:user|password|fragment)-marker/u);
        return true;
      },
    );
  }
});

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

// A provider may omit personal name parts. The policy must accept that metadata
// while retaining required email and all existing validation and edit permissions.
void test("Keycloak personal names are optional while email remains required", async () => {
  const value: unknown = JSON.parse(await readFile("deploy/keycloak/user-profile.json", "utf8"));
  assert.ok(typeof value === "object" && value !== null && "attributes" in value);
  assert.ok(Array.isArray(value.attributes));
  for (const name of ["firstName", "lastName", "email"]) {
    const found: unknown = value.attributes.find(
      (attribute: unknown) =>
        typeof attribute === "object" &&
        attribute !== null &&
        "name" in attribute &&
        attribute.name === name,
    );
    assert.ok(typeof found === "object" && found !== null);
    if (name === "email") {
      assert.ok("required" in found);
      assert.deepEqual(found.required, { roles: ["user"] });
    } else {
      assert.equal(
        "required" in found,
        false,
        "Absent names are metadata, not an enrollment prerequisite",
      );
    }
    assert.ok("validations" in found && "permissions" in found);
    assert.deepEqual(found.permissions, { edit: ["admin", "user"], view: ["admin", "user"] });
    assert.deepEqual(
      found.validations,
      name === "email"
        ? { email: {}, length: { max: 255 } }
        : { length: { max: 255 }, "person-name-prohibited-characters": {} },
    );
  }
});
