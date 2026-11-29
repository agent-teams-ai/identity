import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Pool } from "pg";

// This compiled TEST command controls only the disposable GetTok client's token
// lifetime and one native Keycloak session. The consumer restores the lifetime
// immediately after a new real login; already issued tokens are never changed.
// Receipt reads use the owning Identity database without executing a mutation.
const required = (name: string): string => {
  const value = process.env[name];
  assert.ok(value !== undefined && value.length > 0, `Native session control requires ${name}`);
  return value;
};
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const issuer = new URL(required("IDENTITY_TEST_ISSUER"));
assert.equal(issuer.href, "http://127.0.0.1:18080/realms/identity-test");
assert.equal(required("KC_BOOTSTRAP_ADMIN_CLIENT_ID"), "identity-disposable-native-admin");
const signal = AbortSignal.timeout(15_000);
const lifetimeAttribute = "access.token.lifespan";
const clientId = "gettok-test-bff";
const shortLifetime = "30";

async function json(response: Response): Promise<unknown> {
  const text = await response.text();
  assert.ok(text.length <= 65_536, "Native provider response must remain bounded");
  return JSON.parse(text);
}

const tokenResponse = await fetch(new URL("/realms/master/protocol/openid-connect/token", issuer), {
  method: "POST",
  body: new URLSearchParams({
    grant_type: "client_credentials",
    client_id: required("KC_BOOTSTRAP_ADMIN_CLIENT_ID"),
    client_secret: required("KC_BOOTSTRAP_ADMIN_CLIENT_SECRET"),
  }),
  redirect: "error",
  signal,
});
assert.equal(tokenResponse.status, 200, "Disposable administration must authenticate");
const token: unknown = await json(tokenResponse);
assert.ok(object(token) && typeof token.access_token === "string" && token.access_token.length > 0);
const authorization = `Bearer ${token.access_token}`;

async function request(path: string, method = "GET", body?: string): Promise<Response> {
  assert.ok(path.startsWith("/admin/realms/identity-test/"));
  return fetch(new URL(path, issuer), {
    method,
    headers: {
      authorization,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body }),
    redirect: "error",
    signal,
  });
}

async function read(path: string): Promise<unknown> {
  const response = await request(path);
  assert.equal(response.status, 200, "Native provider observation must succeed");
  return json(response);
}

async function client() {
  const matches: unknown = await read(
    "/admin/realms/identity-test/clients?clientId=gettok-test-bff",
  );
  assert.ok(Array.isArray(matches) && matches.length === 1);
  const match: unknown = matches[0];
  assert.ok(object(match) && typeof match.id === "string");
  const path = `/admin/realms/identity-test/clients/${encodeURIComponent(match.id)}`;
  const value = await read(path);
  assert.ok(object(value) && value.clientId === clientId && object(value.attributes));
  assert.ok(value.enabled === true && value.standardFlowEnabled === true);
  assert.ok(value.adminUrl === undefined || value.adminUrl === "");
  assert.ok(value.frontchannelLogout === undefined || value.frontchannelLogout === false);
  assert.ok(
    value.attributes["backchannel.logout.url"] === undefined ||
      value.attributes["backchannel.logout.url"] === "",
    "The TEST client must have no native logout notification destination",
  );
  return { path, value, attributes: value.attributes };
}

async function lifetime(action: "shorten" | "restore"): Promise<void> {
  const current = await client();
  const previous = current.attributes[lifetimeAttribute];
  if (action === "shorten") {
    assert.equal(previous, undefined, "Only the original inherited TEST lifetime may be shortened");
  } else {
    assert.ok(previous === undefined || previous === shortLifetime);
  }
  const attributes = { ...current.attributes };
  if (action === "shorten") {
    attributes[lifetimeAttribute] = shortLifetime;
  } else {
    delete attributes[lifetimeAttribute];
  }
  const expected = { ...current.value, attributes };
  if (!isDeepStrictEqual(current.value, expected)) {
    const payload = { ...expected, attributes: { ...attributes } };
    if (action === "restore") {
      payload.attributes[lifetimeAttribute] = null;
    }
    const response = await request(current.path, "PUT", JSON.stringify(payload));
    assert.equal(response.status, 204, "Only the owned TEST client lifetime may change");
    await response.body?.cancel();
  }
  const observed = await read(current.path);
  assert.ok(
    isDeepStrictEqual(observed, expected),
    "Client readback must preserve every other setting",
  );
  process.stdout.write(
    `${JSON.stringify({ nativeProviderSessionControl: action, lifetimeSeconds: action === "shorten" ? 30 : 300 })}\n`,
  );
}

async function sessions(subject: string) {
  const user = await read(`/admin/realms/identity-test/users/${encodeURIComponent(subject)}`);
  assert.ok(object(user) && user.id === subject && user.username === "fixture-gettok");
  const values = await read(
    `/admin/realms/identity-test/users/${encodeURIComponent(subject)}/sessions`,
  );
  assert.ok(Array.isArray(values) && values.length <= 32);
  const result = values.map((value: unknown) => {
    assert.ok(object(value) && typeof value.id === "string" && value.userId === subject);
    assert.ok(object(value.clients));
    const clientIds = Object.values(value.clients);
    assert.ok(clientIds.every((registeredClientId) => typeof registeredClientId === "string"));
    return { id: value.id, clientIds };
  });
  assert.equal(new Set(result.map((value) => value.id)).size, result.length);
  return result;
}

async function receipt(subject: string, sessionId: string, accountId: string) {
  const databaseUrl = required("IDENTITY_TEST_DATABASE_URL");
  const database = new URL(databaseUrl);
  assert.ok(
    ["postgres:", "postgresql:"].includes(database.protocol) &&
      ["127.0.0.1", "[::1]"].includes(database.hostname) &&
      database.pathname === "/identity_test" &&
      database.search === "" &&
      database.hash === "",
    "Only the owning disposable Identity database is admitted",
  );
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 2_000,
    query_timeout: 4_000,
    options: "-c default_transaction_read_only=on",
  });
  let idleFailure = false;
  pool.on("error", () => {
    idleFailure = true;
  });
  let result: { receiptSha256: string; proofValidUntilMs: number };
  try {
    const rows = await pool.query<{ snapshot: string; proof_valid_until_ms: string }>(
      `SELECT to_jsonb(receipt)::text AS snapshot, proof_valid_until_ms
       FROM identity_resolution_receipts AS receipt
       WHERE authority_id = 'keycloak-test' AND issuer = $1 AND subject = $2
         AND consumer_id = 'gettok' AND authority_session_id = $3 AND account_id = $4`,
      [issuer.href, subject, sessionId, accountId],
    );
    assert.equal(rows.rows.length, 1, "The one new login must own one exact authority receipt");
    const row = rows.rows[0];
    assert.ok(row !== undefined);
    const proofValidUntilMs = Number(row.proof_valid_until_ms);
    assert.ok(Number.isSafeInteger(proofValidUntilMs) && proofValidUntilMs > 0);
    result = {
      receiptSha256: createHash("sha256").update(row.snapshot).digest("hex"),
      proofValidUntilMs,
    };
  } finally {
    await pool.end();
  }
  assert.ok(!idleFailure, "Receipt observation and database cleanup must succeed");
  return result;
}

async function observeSession(
  action: "logout" | "verify",
  subject: string,
  sessionId: string,
  accountId: string,
) {
  const current = await client();
  assert.equal(current.attributes[lifetimeAttribute], undefined, "Restore precedes native logout");
  const before = await sessions(subject);
  const existing = before.find((value) => value.id === sessionId);
  const original = await receipt(subject, sessionId, accountId);
  if (action === "logout") {
    assert.ok(existing !== undefined);
    assert.ok(existing.clientIds.includes(clientId));
    assert.ok(before.length > 1, "Another real native session must discriminate a broader logout");
    const response = await request(
      `/admin/realms/identity-test/sessions/${encodeURIComponent(sessionId)}?isOffline=false`,
      "DELETE",
    );
    assert.equal(response.status, 204, "The exact native session must be removed");
    await response.body?.cancel();
    const remaining = await sessions(subject);
    assert.ok(
      isDeepStrictEqual(
        remaining.map((value) => value.id).toSorted(),
        before
          .filter((value) => value.id !== sessionId)
          .map((value) => value.id)
          .toSorted(),
      ),
      "Native logout must remove only the captured session",
    );
  } else {
    assert.equal(existing, undefined, "The original provider session must stay absent");
  }
  process.stdout.write(
    `${JSON.stringify({
      nativeProviderSessionControl: action,
      notification: "not-configured",
      ...original,
    })}\n`,
  );
}

const [action, subject, sessionId, accountId, ...extra] = process.argv.slice(2);
assert.equal(extra.length, 0);
if (action === "shorten" || action === "restore") {
  assert.ok(subject === undefined && sessionId === undefined && accountId === undefined);
  const realmResponse = await fetch(new URL("/admin/realms/identity-test", issuer), {
    headers: { authorization },
    redirect: "error",
    signal,
  });
  assert.equal(realmResponse.status, 200);
  const realm: unknown = await json(realmResponse);
  assert.ok(object(realm) && realm.realm === "identity-test" && realm.accessTokenLifespan === 300);
  await lifetime(action);
} else {
  assert.ok(action === "logout" || action === "verify");
  assert.ok(subject !== undefined && sessionId !== undefined && accountId !== undefined);
  for (const value of [subject, sessionId, accountId]) {
    assert.match(value, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
  }
  await observeSession(action, subject, sessionId, accountId);
}
