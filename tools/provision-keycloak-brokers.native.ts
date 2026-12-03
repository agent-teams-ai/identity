import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { qualifyAccountConsoleLinking } from "./keycloak-account-console.browser.ts";
import { applyAccountConsoleProfile } from "./keycloak-account-console-profile.ts";
import type * as EmailFixture from "./keycloak-email-fixture.js";
import type { BROKER_LOGIN_FLOW, provisionKeycloakBrokers } from "./provision-keycloak-brokers.js";
import type { startGithubBrokerFixture } from "./keycloak-social-fixture.js";

/**
 * provision-keycloak-brokers.native.ts qualifies built-in social brokers against
 * the actual disposable Keycloak provider and controlled OAuth peers. The fixed
 * no-link flow must preserve unique local ownership while requiring independent
 * central email verification before the product receives an authorization code.
 *
 * The source-owned user profile treats personal names as optional metadata.
 * Qualification installs that complete policy before broker enrollment, then uses
 * a Google identity without a family name to prove that validation reaches the
 * real verification-mail action instead of requiring fabricated personal data.
 * The console profile is applied through targeted subresources; the consumer
 * lane additionally runs its shipped UI and SDK before restoring both brokers.
 * Tokens and signed mail links stay inside the disposable qualification process.
 */

type Fixture = Awaited<ReturnType<typeof startGithubBrokerFixture>>;
type Provider = "github" | "gitlab" | "google";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** NativeBrokerInput names the launcher-owned disposable provider and qualification prerequisites. */
interface NativeBrokerInput {
  readonly issuer: string;
  readonly adminClientId: string;
  readonly adminClientSecret: string;
  readonly humanClientSecret: string;
  readonly fixtures: Readonly<Record<Provider, Fixture>> & {
    readonly email: typeof EmailFixture;
  };
  readonly provisionBrokers: typeof provisionKeycloakBrokers;
  readonly firstBrokerLoginFlow: typeof BROKER_LOGIN_FLOW;
  readonly accountConsoleBrowser: boolean; // Real browser qualification in the consumer-owned CI lane.
}

const callback = "http://127.0.0.1:18181/callback";

interface BrokerAuthorization {
  readonly callback: URL | undefined;
  readonly verifier: string;
  readonly status: number;
  readonly resume: (url: URL) => Promise<BrokerAuthorization>;
}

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
): Promise<BrokerAuthorization> {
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
  const resume = async (start: URL): Promise<BrokerAuthorization> => {
    let next = start;
    for (let hop = 0; hop < 12; hop += 1) {
      if (next.origin + next.pathname === callback) {
        assert.ok(
          next.searchParams.get("state") === state,
          "Callback state matches its transaction",
        );
        return { callback: next, verifier, status: 302, resume };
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
        return { callback: undefined, verifier, status: response.status, resume };
      }
    }
    throw new Error("TEST social authorization exceeded its redirect bound");
  };
  return resume(url);
}

async function exchangeCode(
  issuer: URL,
  humanClientSecret: string,
  authorization: BrokerAuthorization,
): Promise<Response> {
  const code = authorization.callback?.searchParams.get("code");
  assert.ok(
    typeof code === "string" && code.length > 0,
    "Native broker login reaches the exact product callback with a code",
  );
  return fetch(issuer.href + "/protocol/openid-connect/token", {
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
}

async function subject(
  issuer: URL,
  humanClientSecret: string,
  authorization: BrokerAuthorization,
  verifiedEmail?: string,
): Promise<string> {
  const response = await exchangeCode(issuer, humanClientSecret, authorization);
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
  if (verifiedEmail !== undefined) {
    assert.equal(user.email, verifiedEmail);
    assert.equal(user.email_verified, true, "Actual Keycloak userinfo reports verified email");
  }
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

/**
 * qualifyFreshEmail proves that a new Google account without a family name must
 * complete the actual central verification-mail action before product admission.
 * The caller supplies the running disposable provider, isolated mail peer and
 * source-owned optional-name profile. A blocked pre-verification callback,
 * unchanged subject and rejected replay establish the sequence; existing realm
 * mail settings are restored and the mail peer closes after every outcome.
 */
async function qualifyFreshEmail(input: NativeBrokerInput, issuer: URL, admin: TestAdmin) {
  const realm = await admin("");
  assert.ok(record(realm) && typeof realm.verifyEmail === "boolean");
  const email = "google-verify-email@example.test";
  const mail = await input.fixtures.email.startKeycloakEmailFixture(email);
  try {
    await admin("", "PUT", {
      verifyEmail: true,
      smtpServer: {
        host: "127.0.0.1",
        port: String(mail.port),
        from: "identity-test@example.test",
        auth: "false",
        starttls: "false",
        ssl: "false",
      },
    });
    const path = "/users?email=" + encodeURIComponent(email) + "&exact=true";
    assert.deepEqual(await admin(path), [], "This is a fresh upstream enrollment");
    input.fixtures.google.setIdentity({
      id: 53003,
      login: "google-verify-email",
      name: "VerifyEmail",
      email,
    });
    const pending = await authorizeBroker(issuer, input.fixtures, "google");
    assert.ok(pending.callback === undefined, "Unverified enrollment cannot reach the product");
    assert.equal(pending.status, 200, "Keycloak presents its required action");
    const users = await admin(path);
    assert.ok(Array.isArray(users) && users.length === 1);
    const user: unknown = users[0];
    assert.ok(record(user) && typeof user.id === "string");
    assert.equal(user.emailVerified, false, "Upstream verified email is not trusted");
    assert.ok(
      user.lastName === undefined || user.lastName === "",
      "Google enrollment without a family name does not fabricate one",
    );
    assert.ok(Array.isArray(user.requiredActions) && user.requiredActions.includes("VERIFY_EMAIL"));
    assert.deepEqual(await admin("/users/" + user.id + "/sessions"), []);

    // Keep the signed action URL in memory; never print it in the witness.
    const link = input.fixtures.email.keycloakVerificationLink(mail.message(), issuer);
    const verified = await pending.resume(link);
    assert.equal(
      await subject(issuer, input.humanClientSecret, verified, email),
      user.id,
      "Verification preserves the new realm subject",
    );
    const stored = await admin("/users/" + user.id);
    assert.ok(record(stored));
    assert.equal(stored.emailVerified, true, "Only the real mail action verifies the account");
    const reusedCode = await exchangeCode(issuer, input.humanClientSecret, verified);
    assert.equal(reusedCode.status, 400, "The product authorization code is one-use");
    const rejected: unknown = await reusedCode.json();
    assert.ok(record(rejected) && rejected.error === "invalid_grant");
    const reusedLink = await pending.resume(link);
    assert.ok(reusedLink.callback === undefined, "Reopening the email cannot issue a new code");
    assert.ok(reusedLink.status === 200 || reusedLink.status === 400);
    return { blockedBeforeVerification: true, verifiedSameSubject: true, replayBlocked: true };
  } finally {
    try {
      await admin("", "PUT", {
        verifyEmail: realm.verifyEmail,
        smtpServer: realm.smtpServer ?? {},
      });
    } finally {
      await mail.close();
    }
  }
}

async function qualifyBrokerLogin(
  input: NativeBrokerInput,
  issuer: URL,
  admin: TestAdmin,
  provider: Provider,
) {
  const fixture = input.fixtures[provider];
  const stored = await admin("/identity-provider/instances/" + provider);
  assert.ok(record(stored) && record(stored.config));
  assert.equal(stored.trustEmail, false);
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
    const freshEmail =
      provider === "google" ? await qualifyFreshEmail(input, issuer, admin) : undefined;
    return {
      firstLogin: true,
      repeatSubject: true,
      emailConflict: true,
      cancellation: true,
      ...(provider === "google" ? { signatureValidation: true } : {}),
      ...(freshEmail === undefined ? {} : { freshEmail }),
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

/**
 * qualifyKeycloakBrokers installs the source-owned profile and qualifies every
 * supported broker through its actual pinned native implementation. The owning
 * launcher must already have started isolated TEST peers and Keycloak; this
 * routine accepts only that fixed local realm. Full profile response and readback
 * equality precede enrollment, while existing disabled provisioning, unique-owner
 * rejection, signature validation and central-mail verification remain mandatory
 * observations rather than configuration-only success claims. The consumer lane
 * additionally runs the shipped console with its pinned browser installation;
 * both temporary broker enables are restored after success or failure.
 */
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
      // The native user-profile PUT returns the complete configuration with 200;
      // mapper creation returns 201, while realm, provider and scope updates return
      // 204 without a JSON body. The native API owns these distinct statuses.
      method === "GET" || path === "/users/profile"
        ? 200
        : method === "POST" && path.endsWith("/protocol-mappers/models")
          ? 201
          : 204,
      "Actual TEST admin operation succeeds",
    );
    if (method === "GET" || path === "/users/profile") {
      return response.json();
    }
    await response.body?.cancel();
    return undefined;
  };
  const userProfile: unknown = JSON.parse(
    await readFile("deploy/keycloak/user-profile.json", "utf8"),
  );
  assert.deepEqual(await admin("/users/profile", "PUT", userProfile), userProfile);
  assert.deepEqual(await admin("/users/profile"), userProfile);
  assert.equal(await applyAccountConsoleProfile(admin), "created");
  assert.equal(await applyAccountConsoleProfile(admin), "verified");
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
  if (input.accountConsoleBrowser) {
    const baselines: { provider: "google" | "github"; body: Record<string, unknown> }[] = [];
    try {
      for (const provider of ["google", "github"] as const) {
        const stored = await admin("/identity-provider/instances/" + provider);
        assert.ok(record(stored) && record(stored.config) && stored.enabled === false);
        const fixture = input.fixtures[provider];
        const body = {
          ...stored,
          config: {
            ...stored.config,
            clientId: fixture.clientId,
            clientSecret: fixture.clientSecret,
            ...(provider === "github" ? { baseUrl: fixture.origin, apiUrl: fixture.origin } : {}),
          },
        };
        // Register cleanup before enabling: a lost successful response must still restore this disposable provider rather than leave it active for later tests.
        baselines.push({ provider, body });
        await admin("/identity-provider/instances/" + provider, "PUT", { ...body, enabled: true });
      }
      await qualifyAccountConsoleLinking({
        issuer,
        admin,
        google: input.fixtures.google,
        github: input.fixtures.github,
      });
    } finally {
      // Join both restorations even if one fails; teardown must not race a remaining provider write or report successful cleanup after a partial failure.
      const restored = await Promise.allSettled(
        baselines.map(({ provider, body }) =>
          admin("/identity-provider/instances/" + provider, "PUT", body),
        ),
      );
      assert.ok(
        restored.every((result) => result.status === "fulfilled"),
        "Native console broker cleanup succeeds",
      );
    }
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
