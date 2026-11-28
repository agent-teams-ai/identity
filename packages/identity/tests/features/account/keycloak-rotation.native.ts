import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { setTimeout as delay } from "node:timers/promises";
import { decodeProtectedHeader } from "jose";
import { AuthenticationFailure } from "../../../src/features/account/application/ports/authentication.js";
import {
  createKeycloakAuthentication,
  type KeycloakAuthenticationConfig,
} from "../../../src/features/account/adapters/inbound/keycloak-authentication.js";
import {
  authorize,
  exchangeCode,
  nativeConfiguration,
  requiredToken,
  tokenRequest,
} from "./keycloak-browser-fixture.js";

const configuration = nativeConfiguration();
const issuer = new URL(configuration.issuer);
assert.equal(
  issuer.href,
  "http://127.0.0.1:18080/realms/identity-test",
  "Disposable TEST realm only",
);
const signal = AbortSignal.timeout(55_000);
const verifierConfiguration: KeycloakAuthenticationConfig = {
  issuer: configuration.issuer,
  authorityId: "keycloak-test",
  authorityIncarnation: "keycloak-test-v1",
  clients: [
    {
      kind: "human",
      clientId: configuration.humanClientId,
      consumerId: "gettok",
      providerControlPolicyId: "gettok-ordinary-login",
      policyVersion: "1",
    },
  ],
};
const adapters = [
  createKeycloakAuthentication(verifierConfiguration),
  createKeycloakAuthentication(verifierConfiguration),
] as const;
const denied = (error: unknown): boolean =>
  error instanceof AuthenticationFailure && error.reason === "UNAUTHENTICATED";

function observeJwks() {
  const sending = channel("undici:client:sendHeaders");
  const receiving = channel("undici:request:headers");
  let sent = 0;
  let received = 0;
  let invalid = false;
  const matches = (message: unknown): boolean => {
    if (typeof message !== "object" || message === null || !("request" in message)) {
      return false;
    }
    const request = message.request;
    if (
      typeof request !== "object" ||
      request === null ||
      !("origin" in request) ||
      !("path" in request) ||
      !("method" in request)
    ) {
      return false;
    }
    const origin = request.origin instanceof URL ? request.origin.origin : request.origin;
    if (
      origin !== issuer.origin ||
      request.path !== issuer.pathname + "/protocol/openid-connect/certs"
    ) {
      return false;
    }
    if (request.method !== "GET") {
      invalid = true;
    }
    return true;
  };
  const onSend = (message: unknown): void => {
    if (matches(message)) {
      sent += 1;
    }
  };
  const onResponse = (message: unknown): void => {
    if (!matches(message)) {
      return;
    }
    received += 1;
    if (
      typeof message !== "object" ||
      message === null ||
      !("response" in message) ||
      typeof message.response !== "object" ||
      message.response === null ||
      !("statusCode" in message.response) ||
      message.response.statusCode !== 200
    ) {
      invalid = true;
    }
  };
  // Native Undici diagnostics observe real HTTP without replacing fetch or keys.
  // Subscribers are nonthrowing and never inspect headers, bodies or credentials.
  sending.subscribe(onSend);
  receiving.subscribe(onResponse);
  return {
    assertExchanges: (expected: number): void => {
      assert.equal(invalid, false, "Only successful GET requests supply issuer keys");
      assert.equal(sent, expected, "Actual JWKS HTTP sends stay within the phase bound");
      assert.equal(received, expected, "Every counted JWKS request receives HTTP 200");
    },
    count: (): number => sent,
    close: (): void => {
      sending.unsubscribe(onSend);
      receiving.unsubscribe(onResponse);
    },
  };
}

async function denyBurst(tokens: readonly string[]): Promise<void> {
  await Promise.all(
    adapters.flatMap((adapter) =>
      tokens.map((token) => assert.rejects(adapter.authenticate(token, signal), denied)),
    ),
  );
}

async function issue(): Promise<string> {
  const response = await exchangeCode(configuration, await authorize(configuration));
  assert.equal(response.status, 200, "Actual provider issues the PKCE credential");
  return requiredToken(await response.json(), "access_token");
}

async function administrator(): Promise<string> {
  const id = process.env.KC_BOOTSTRAP_ADMIN_CLIENT_ID;
  const secret = process.env.KC_BOOTSTRAP_ADMIN_CLIENT_SECRET;
  assert.ok(
    id !== undefined && id.length > 0 && secret !== undefined && secret.length > 0,
    "Launcher supplies disposable admin credentials",
  );
  const response = await tokenRequest(
    { ...configuration, issuer: issuer.origin + "/realms/master" },
    id,
    secret,
    { grant_type: "client_credentials" },
  );
  assert.equal(response.status, 200, "Disposable bootstrap admin grant succeeds");
  return requiredToken(await response.json(), "access_token");
}

async function nextPriority(accessToken: string, oldKid: string): Promise<number> {
  const response = await fetch(issuer.origin + "/admin/realms/identity-test/keys", {
    headers: { authorization: "Bearer " + accessToken },
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  assert.equal(response.status, 200, "Actual realm exposes public key metadata");
  const metadata: unknown = await response.json();
  assert.ok(
    typeof metadata === "object" && metadata !== null && "active" in metadata && "keys" in metadata,
  );
  assert.ok(
    typeof metadata.active === "object" && metadata.active !== null && "RS256" in metadata.active,
  );
  assert.equal(metadata.active.RS256, oldKid, "Original token uses the actual active provider key");
  assert.ok(Array.isArray(metadata.keys) && metadata.keys.length > 0 && metadata.keys.length < 16);
  const keys: readonly unknown[] = metadata.keys;
  let priority = 0;
  for (const key of keys) {
    assert.ok(
      typeof key === "object" &&
        key !== null &&
        "providerPriority" in key &&
        typeof key.providerPriority === "number" &&
        Number.isSafeInteger(key.providerPriority) &&
        Math.abs(key.providerPriority) < 1_000_000,
    );
    priority = Math.max(priority, key.providerPriority);
  }
  return priority + 1;
}

async function rotate(accessToken: string, priority: number): Promise<void> {
  const response = await fetch(issuer.origin + "/admin/realms/identity-test/components", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { authorization: "Bearer " + accessToken, "content-type": "application/json" },
    body: JSON.stringify({
      name: "native-test-rsa-rotation",
      providerId: "rsa-generated",
      providerType: "org.keycloak.keys.KeyProvider",
      config: {
        priority: [String(priority)],
        enabled: ["true"],
        active: ["true"],
        algorithm: ["RS256"],
        keySize: ["2048"],
      },
    }),
  });
  assert.equal(response.status, 201, "Keycloak creates its own replacement signing key");
  await response.body?.cancel();
}

const observation = observeJwks();
try {
  const oldToken = await issue();
  const original = await adapters[0].authenticate(oldToken, signal);
  assert.ok(original.kind === "human");
  observation.assertExchanges(1);
  assert.deepEqual(await adapters[1].authenticate(oldToken, signal), original);
  observation.assertExchanges(2);
  const warmedAt = performance.now();
  const requireOld = async (): Promise<void> => {
    for (const adapter of adapters) {
      assert.deepEqual(await adapter.authenticate(oldToken, signal), original);
    }
  };
  const [oldHeader, oldPayload, oldSignature] = oldToken.split(".");
  assert.ok(oldHeader !== undefined && oldPayload !== undefined && oldSignature !== undefined);
  const oldKid = decodeProtectedHeader(oldToken).kid;
  assert.ok(typeof oldKid === "string" && oldKid.length > 0);
  const unknownTokens = Array.from({ length: 64 }, (_, index) => {
    const header = Buffer.from(
      JSON.stringify({ ...decodeProtectedHeader(oldToken), kid: `native-unknown-${index}` }),
    ).toString("base64url");
    return `${header}.${oldPayload}.${oldSignature}`;
  });
  await denyBurst(unknownTokens);
  observation.assertExchanges(2);

  const adminToken = await administrator();
  await rotate(adminToken, await nextPriority(adminToken, oldKid));
  const newToken = await issue();
  const newKid = decodeProtectedHeader(newToken).kid;
  assert.ok(
    typeof newKid === "string" && newKid.length > 0 && newKid !== oldKid,
    "Actual provider signs with a different key",
  );
  await requireOld();

  // Both successful warm fills precede this real clock anchor. Keep the original
  // verifier instances and tokens while their production 30-second cooldown elapses.
  while (performance.now() - warmedAt < 30_100) {
    await requireOld();
    await delay(1_000, undefined, { signal });
  }
  signal.throwIfAborted();
  observation.assertExchanges(2);
  await denyBurst(unknownTokens);
  observation.assertExchanges(4);
  for (const adapter of adapters) {
    const rotated = await adapter.authenticate(newToken, signal);
    assert.ok(rotated.kind === "human");
    assert.equal(rotated.subject, original.subject);
    assert.equal(rotated.proof.profile, "provider-session-control-v1");
  }
  await requireOld();

  const [header, payload, signature] = newToken.split(".");
  assert.ok(header !== undefined && payload !== undefined && signature !== undefined);
  const unknownHeader = Buffer.from(
    JSON.stringify({ ...decodeProtectedHeader(newToken), kid: "native-rotation-unknown-kid" }),
  ).toString("base64url");
  await denyBurst([
    `${unknownHeader}.${payload}.${signature}`,
    `${header}.${payload}.AA`,
    "malformed.native.token",
  ]);
  observation.assertExchanges(4);
  process.stdout.write(
    `${JSON.stringify({
      nativeSigningKeyOverlap: "passed",
      warmVerifierRefresh: "passed",
      warmVerifierMilliseconds: Math.round(performance.now() - warmedAt),
      independentVerifierCaches: adapters.length,
      unknownKidBurst: "passed",
      unknownKidAttempts: unknownTokens.length * adapters.length * 2,
      jwksHttpExchanges: observation.count(),
      unknownAndTamperedTokens: "denied",
      keyRetirement: "not-qualified",
    })}\n`,
  );
} finally {
  observation.close();
}
