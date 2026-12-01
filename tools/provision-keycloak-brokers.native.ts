import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { BROKER_LOGIN_FLOW, provisionKeycloakBrokers } from "./provision-keycloak-brokers.js";
import type { startGithubBrokerFixture } from "./keycloak-social-fixture.js";

type Fixture = Awaited<ReturnType<typeof startGithubBrokerFixture>>;
type Provider = "github" | "gitlab" | "google";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface NativeBrokerInput {
  readonly issuer: string;
  readonly adminClientId: string;
  readonly adminClientSecret: string;
  readonly humanClientSecret: string;
  readonly fixtures: Readonly<Record<Provider, Fixture>>;
  readonly provisionBrokers: typeof provisionKeycloakBrokers;
  readonly firstBrokerLoginFlow: typeof BROKER_LOGIN_FLOW;
}

const callback = "http://127.0.0.1:18181/callback";

function storeCookies(response: Response, cookies: Map<string, string>): void {
  for (const cookie of response.headers.getSetCookie()) {
    const first = cookie.split(";")[0] ?? "";
    const at = first.indexOf("=");
    if (at <= 0) {
      continue;
    }
    const name = first.slice(0, at);
    if (/max-age=0(?:;|$)/iu.test(cookie)) {
      cookies.delete(name);
    } else {
      cookies.set(name, first.slice(at + 1));
    }
  }
}

async function authorizeBroker(
  issuer: URL,
  fixtures: Readonly<Record<Provider, Fixture>>,
  provider: Provider,
) {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL(issuer.href + "/protocol/openid-connect/auth");
  url.search = new URLSearchParams({
    client_id: "gettok-test-bff",
    redirect_uri: callback,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce: randomBytes(24).toString("base64url"),
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    kc_idp_hint: provider,
  }).toString();
  const cookies = new Map<string, string>();
  let next = url;
  for (let hop = 0; hop < 12; hop += 1) {
    if (next.origin + next.pathname === callback) {
      assert.equal(next.searchParams.get("state"), state);
      return { callback: next, verifier, status: 302 };
    }
    const fixture = fixtures[provider];
    const isUpstreamAuthorization =
      (provider === "gitlab" &&
        next.origin === "https://gitlab.com" &&
        next.pathname === "/oauth/authorize") ||
      (provider === "google" &&
        next.origin === "https://accounts.google.com" &&
        next.pathname === "/o/oauth2/v2/auth");
    assert.ok(
      next.origin === issuer.origin || next.origin === fixture.origin || isUpstreamAuthorization,
    );
    const target = isUpstreamAuthorization
      ? fixture.origin + next.pathname + next.search
      : next.href;
    const response = await fetch(target, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers:
        next.origin === issuer.origin && cookies.size > 0
          ? { cookie: [...cookies].map(([key, value]) => key + "=" + value).join("; ") }
          : {},
    });
    if (next.origin === issuer.origin) {
      storeCookies(response, cookies);
    }
    const location = response.headers.get("location");
    await response.body?.cancel();
    if ((response.status === 302 || response.status === 303) && location !== null) {
      next = new URL(location, next);
    } else {
      return { callback: undefined, verifier, status: response.status };
    }
  }
  throw new Error("TEST social authorization exceeded its redirect bound");
}

async function subject(
  issuer: URL,
  humanClientSecret: string,
  authorization: Awaited<ReturnType<typeof authorizeBroker>>,
): Promise<string> {
  const code = authorization.callback?.searchParams.get("code");
  assert.ok(
    typeof code === "string" && code.length > 0,
    "Native broker login reaches the exact product callback with a code",
  );
  const response = await fetch(issuer.href + "/protocol/openid-connect/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization:
        "Basic " + Buffer.from("gettok-test-bff:" + humanClientSecret).toString("base64"),
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      redirect_uri: callback,
      code,
      code_verifier: authorization.verifier,
    }),
  });
  assert.equal(response.status, 200, "Native product code/PKCE exchange succeeds");
  const grant: unknown = await response.json();
  assert.ok(record(grant) && typeof grant.access_token === "string");
  const userinfo = await fetch(issuer.href + "/protocol/openid-connect/userinfo", {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Bearer " + grant.access_token },
  });
  assert.equal(userinfo.status, 200);
  const user: unknown = await userinfo.json();
  assert.ok(record(user) && typeof user.sub === "string" && user.sub.length > 0);
  return user.sub;
}

async function bootstrapAdminToken(input: NativeBrokerInput, issuer: URL): Promise<string> {
  const token = await fetch(issuer.origin + "/realms/master/protocol/openid-connect/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: input.adminClientId,
      client_secret: input.adminClientSecret,
      grant_type: "client_credentials",
    }),
  });
  assert.equal(token.status, 200, "Disposable bootstrap admin grant succeeds");
  const parsed: unknown = await token.json();
  assert.ok(record(parsed) && typeof parsed.access_token === "string");
  return parsed.access_token;
}

type TestAdmin = (path: string, method?: string, body?: unknown) => Promise<unknown>;

async function qualifyBrokerLogin(
  input: NativeBrokerInput,
  issuer: URL,
  admin: TestAdmin,
  provider: Provider,
) {
  const fixture = input.fixtures[provider];
  const stored = await admin("/identity-provider/instances/" + provider);
  assert.ok(record(stored) && record(stored.config));
  const active = {
    ...stored,
    enabled: true,
    config: {
      ...stored.config,
      clientId: fixture.clientId,
      clientSecret: fixture.clientSecret,
      ...(provider === "github" ? { baseUrl: fixture.origin, apiUrl: fixture.origin } : {}),
    },
  };
  await admin("/identity-provider/instances/" + provider, "PUT", active);
  try {
    const first = await subject(
      issuer,
      input.humanClientSecret,
      await authorizeBroker(issuer, input.fixtures, provider),
    );
    const externalId = { github: 51001, gitlab: 52001, google: 53001 }[provider];
    fixture.setIdentity({
      id: externalId,
      login: provider + "-renamed",
      name: "Renamed Person",
      email: provider + "-renamed@example.test",
    });
    const repeat = await subject(
      issuer,
      input.humanClientSecret,
      await authorizeBroker(issuer, input.fixtures, provider),
    );
    assert.equal(repeat, first, "Immutable provider ID preserves the realm subject after rename");
    const bindings = await admin("/users/" + first + "/federated-identity");
    assert.ok(Array.isArray(bindings) && bindings.length === 1);
    const binding: unknown = bindings[0];
    assert.ok(record(binding));
    assert.equal(binding.identityProvider, provider);
    assert.equal(binding.userId, String(externalId));
    assert.ok(
      binding.token === undefined || binding.token === null,
      "Upstream credentials are not stored on the binding",
    );
    const user = await admin("/users/" + first);
    assert.ok(record(user) && typeof user.email === "string");
    fixture.setIdentity({
      id: externalId + 1,
      login: provider + "-different-person",
      name: "Different Person",
      email: user.email,
    });
    const conflict = await authorizeBroker(issuer, input.fixtures, provider);
    assert.equal(conflict.status, 409, "Matching email cannot acquire an existing account");
    assert.equal(conflict.callback, undefined);
    assert.deepEqual(await admin("/users/" + first + "/federated-identity"), bindings);
    const tokensBeforeCancel = fixture.counts.tokens;
    fixture.denyNextAuthorization();
    const cancelled = await authorizeBroker(issuer, input.fixtures, provider);
    assert.equal(cancelled.callback?.searchParams.get("code") ?? null, null);
    assert.ok(cancelled.status === 200 || cancelled.callback?.searchParams.has("error") === true);
    assert.equal(fixture.counts.tokens, tokensBeforeCancel, "Cancellation makes no token grant");
    assert.equal(fixture.counts.tokens, 3, "First, repeat and conflict use actual token exchanges");
    assert.equal(fixture.counts.profiles, 3, "Actual broker retrieves each upstream profile");
    if (provider === "github") {
      assert.equal(fixture.counts.emails, 3, "Private email fallback is exercised");
    }
    if (provider === "google") {
      assert.ok(fixture.counts.jwks > 0, "Actual Google broker retrieves its signing keys");
      const profilesBefore = fixture.counts.profiles;
      fixture.invalidateNextIdentityToken();
      const invalid = await authorizeBroker(issuer, input.fixtures, provider);
      assert.equal(
        invalid.callback,
        undefined,
        "A bad ID-token signature cannot reach the product callback",
      );
      assert.ok(invalid.status >= 400 && invalid.status < 600, "Signature validation fails closed");
      assert.equal(fixture.counts.tokens, 4);
      assert.equal(
        fixture.counts.profiles,
        profilesBefore,
        "Invalid identity token is rejected before profile retrieval",
      );
      assert.deepEqual(await admin("/users/" + first + "/federated-identity"), bindings);
    }
    return {
      firstLogin: true,
      repeatSubject: true,
      emailConflict: true,
      cancellation: true,
      ...(provider === "google" ? { signatureValidation: true } : {}),
    };
  } finally {
    await admin("/identity-provider/instances/" + provider, "PUT", {
      ...stored,
      config: {
        ...stored.config,
        clientId: fixture.clientId,
        clientSecret: fixture.clientSecret,
      },
    });
  }
}

/** Called by the owned launcher after its TEST peers and Keycloak are running. */
export async function qualifyKeycloakBrokers(input: NativeBrokerInput): Promise<void> {
  const issuer = new URL(input.issuer);
  assert.equal(issuer.origin, "http://127.0.0.1:18080", "Disposable local Keycloak only");
  assert.equal(issuer.pathname, "/realms/identity-test", "Disposable realm only");
  const accessToken = await bootstrapAdminToken(input, issuer);
  const admin = async (path: string, method = "GET", body?: unknown): Promise<unknown> => {
    const response = await fetch(issuer.origin + "/admin/realms/identity-test" + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: "Bearer " + accessToken, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(
      response.status,
      method === "GET" ? 200 : 204,
      "Actual TEST admin operation succeeds",
    );
    if (method === "GET") {
      return response.json();
    }
    await response.body?.cancel();
    return undefined;
  };
  const provision = {
    adminBaseUrl: issuer.origin,
    realm: "identity-test",
    adminToken: accessToken,
    firstBrokerLoginFlow: input.firstBrokerLoginFlow,
    allowTestLoopback: true,
    credentials: {
      github: {
        clientId: input.fixtures.github.clientId,
        clientSecret: input.fixtures.github.clientSecret,
      },
      gitlab: {
        clientId: input.fixtures.gitlab.clientId,
        clientSecret: input.fixtures.gitlab.clientSecret,
      },
    },
  };
  assert.deepEqual(await input.provisionBrokers(provision), ["github", "gitlab"]);
  await assert.rejects(input.provisionBrokers(provision), /Existing broker aliases/);
  const witnesses: Record<string, unknown> = {};
  const googleOnly = {
    ...provision,
    credentials: {
      google: {
        clientId: input.fixtures.google.clientId,
        clientSecret: input.fixtures.google.clientSecret,
      },
    },
  };
  assert.deepEqual(await input.provisionBrokers(googleOnly), ["google"]);
  await assert.rejects(input.provisionBrokers(googleOnly), /Existing broker aliases/);
  for (const provider of ["github", "gitlab", "google"] as const) {
    witnesses[provider] = await qualifyBrokerLogin(input, issuer, admin, provider);
  }
  process.stdout.write(
    JSON.stringify({
      nativeKeycloakBrokerAdmin: "passed",
      supportedFlow: input.firstBrokerLoginFlow,
      brokers: witnesses,
      peer: "controlled-oauth-fixtures",
      externalOAuth: "not-qualified",
    }) + "\n",
  );
}
