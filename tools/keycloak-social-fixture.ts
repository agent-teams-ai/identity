import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign, timingSafeEqual } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { promisify } from "node:util";

/**
 * keycloak-social-fixture.ts serves bounded local OAuth peers for native built-in
 * broker qualification. Production Keycloak provider implementations own OAuth
 * and identity parsing; these peers supply disposable upstream responses and
 * never forward a request to an external account or service.
 *
 * Each authorization captures its selected synthetic identity before issuing a
 * one-use code and bounded token. Provider-specific response shapes preserve the
 * distinctions exercised by qualification, including omitted optional Google
 * family-name metadata, verified upstream email that central policy must still
 * verify independently, and deliberately invalid signatures checked by Keycloak.
 */

type FixtureProvider = "github" | "gitlab" | "google";

const peerRoutes = {
  github: {
    authorization: "/login/oauth/authorize",
    token: "/login/oauth/access_token",
    profile: "/user",
    jwks: undefined,
    issuer: undefined,
    scope: "user:email",
    initialId: 51001,
  },
  gitlab: {
    authorization: "/oauth/authorize",
    token: "/oauth/token",
    profile: "/api/v4/user",
    jwks: "/oauth/discovery/keys",
    issuer: "https://gitlab.com",
    scope: "read_user openid",
    initialId: 52001,
  },
  google: {
    authorization: "/o/oauth2/v2/auth",
    token: "/token",
    profile: "/v1/userinfo",
    jwks: "/oauth2/v3/certs",
    issuer: "https://accounts.google.com",
    scope: "openid email profile",
    initialId: 53001,
  },
} as const;

export interface GithubFixtureIdentity {
  readonly id: number;
  readonly login: string;
  readonly name: string;
  readonly email: string;
}

interface Authorization {
  readonly identity: GithubFixtureIdentity;
  readonly challenge: string | null;
  readonly nonce: string | null;
}

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
};

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  return address.port;
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    });
  });
}

async function form(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const value: unknown = chunk;
    assert.ok(value instanceof Uint8Array);
    bytes += value.byteLength;
    assert.ok(bytes <= 8192, "Fixture request is bounded");
    chunks.push(value);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

interface BrokerPeer {
  readonly provider: FixtureProvider;
  readonly callback: URL;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly codes: Map<string, Authorization>;
  readonly tokens: Map<string, GithubFixtureIdentity>;
  readonly counts: Record<"authorizations" | "tokens" | "profiles" | "emails" | "jwks", number>;
  readonly signingKey:
    | { publicKey: import("node:crypto").KeyObject; privateKey: import("node:crypto").KeyObject }
    | undefined;
  identity: GithubFixtureIdentity;
  denyNext: boolean;
  invalidSignatureNext: boolean;
}

function authorizePeer(peer: BrokerPeer, url: URL, response: ServerResponse): void {
  const { callback, clientId, codes, counts } = peer;
  assert.equal(url.searchParams.get("client_id"), clientId);
  assert.equal(url.searchParams.get("redirect_uri"), callback.href);
  assert.equal(url.searchParams.get("response_type"), "code");
  if (peer.provider === "google") {
    assert.deepEqual((url.searchParams.get("scope") ?? "").split(" ").toSorted(), [
      "email",
      "openid",
      "profile",
    ]);
    assert.notEqual(url.searchParams.get("access_type"), "offline");
    const nonce = url.searchParams.get("nonce");
    assert.ok(nonce !== null && nonce.length > 0);
  }
  const state = url.searchParams.get("state");
  assert.ok(state !== null && state.length > 0 && state.length <= 8192);
  const challenge = url.searchParams.get("code_challenge");
  if (challenge !== null) {
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  }
  counts.authorizations += 1;
  const redirect = new URL(callback);
  redirect.searchParams.set("state", state);
  if (peer.denyNext) {
    peer.denyNext = false;
    redirect.searchParams.set("error", "access_denied");
  } else {
    assert.ok(codes.size < 32, "Fixture authorization inventory is bounded");
    const code = randomBytes(24).toString("hex");
    codes.set(code, {
      identity: { ...peer.identity },
      challenge,
      nonce: url.searchParams.get("nonce"),
    });
    redirect.searchParams.set("code", code);
  }
  response.writeHead(302, { location: redirect.href, "cache-control": "no-store" });
  response.end();
}

function signedIdentityToken(peer: BrokerPeer, authorization: Authorization): string | undefined {
  const { provider, signingKey, clientId } = peer;
  if (signingKey === undefined) {
    return undefined;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: "fixture-" + provider }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: peerRoutes[provider].issuer,
      sub: String(authorization.identity.id),
      aud: clientId,
      iat: now,
      exp: now + 60,
      auth_time: now,
      nonce: authorization.nonce,
    }),
  ).toString("base64url");
  const signed = header + "." + payload;
  const signature = sign("RSA-SHA256", Buffer.from(signed), signingKey.privateKey);
  if (peer.invalidSignatureNext) {
    peer.invalidSignatureNext = false;
    signature[0] = (signature[0] ?? 0) ^ 1;
  }
  return signed + "." + signature.toString("base64url");
}

async function exchangePeerCode(
  peer: BrokerPeer,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const { provider, callback, clientId, clientSecret, codes, tokens, counts } = peer;
  if (provider === "github") {
    assert.match(request.headers.accept ?? "", /application\/json/u);
  }
  const body = await form(request);
  const basic = request.headers.authorization;
  if (basic === undefined) {
    assert.equal(body.get("client_id"), clientId);
    const secret = Buffer.from(body.get("client_secret") ?? "");
    const expected = Buffer.from(clientSecret);
    assert.ok(secret.length === expected.length && timingSafeEqual(secret, expected));
  } else {
    assert.equal(basic, "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"));
  }
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("redirect_uri"), callback.href);
  const code = body.get("code") ?? "";
  const authorization = codes.get(code);
  codes.delete(code);
  if (authorization === undefined) {
    json(response, 400, { error: "invalid_grant" });
    return;
  }
  if (authorization.challenge !== null) {
    assert.equal(
      createHash("sha256")
        .update(body.get("code_verifier") ?? "")
        .digest("base64url"),
      authorization.challenge,
    );
  }
  assert.ok(tokens.size < 32, "Fixture token inventory is bounded");
  const accessToken = randomBytes(32).toString("hex");
  tokens.set(accessToken, authorization.identity);
  counts.tokens += 1;
  const idToken = signedIdentityToken(peer, authorization);
  json(response, 200, {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: 60,
    scope: peerRoutes[provider].scope,
    ...(idToken === undefined ? {} : { id_token: idToken }),
  });
}

/**
 * servePeerProfile returns the authenticated synthetic identity in the selected
 * provider's native userinfo shape, or refuses an unknown fixture token. Google
 * exposes a family name only when the fixture supplies a second name part;
 * a one-part name must reproduce an absent optional claim instead of inventing
 * another value. GitHub email discovery and GitLab's existing profile fields
 * remain separate provider responses under their unchanged fixture routes.
 */
function servePeerProfile(
  peer: BrokerPeer,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): void {
  const { provider, tokens, counts } = peer;
  const profilePath = peerRoutes[provider].profile;
  const profile = tokens.get((request.headers.authorization ?? "").replace(/^Bearer /u, ""));
  if (profile === undefined) {
    json(response, 401, { message: "Fixture token required" });
    return;
  }
  if (url.pathname === profilePath) {
    counts.profiles += 1;
    json(
      response,
      200,
      provider === "github"
        ? { id: profile.id, login: profile.login, name: profile.name, email: null }
        : provider === "gitlab"
          ? {
              id: profile.id,
              username: profile.login,
              name: profile.name,
              email: profile.email,
            }
          : {
              sub: String(profile.id),
              name: profile.name,
              given_name: profile.name.split(" ")[0],
              ...(profile.name.includes(" ")
                ? { family_name: profile.name.split(" ").slice(1).join(" ") }
                : {}),
              email: profile.email,
              email_verified: true,
            },
    );
  } else {
    counts.emails += 1;
    json(response, 200, [
      { email: profile.email, primary: true, verified: true, visibility: "private" },
    ]);
  }
}

async function handlePeer(
  peer: BrokerPeer,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const { provider, signingKey } = peer;
  const routes = peerRoutes[provider];
  if (request.method === "GET" && url.pathname === routes.authorization) {
    authorizePeer(peer, url, response);
    return;
  }
  if (request.method === "POST" && url.pathname === routes.token) {
    await exchangePeerCode(peer, request, response);
    return;
  }
  if (request.method === "GET" && url.pathname === routes.jwks && signingKey !== undefined) {
    peer.counts.jwks += 1;
    json(response, 200, {
      keys: [
        {
          ...signingKey.publicKey.export({ format: "jwk" }),
          kid: "fixture-" + provider,
          alg: "RS256",
          use: "sig",
        },
      ],
    });
    return;
  }
  if (
    request.method === "GET" &&
    (url.pathname === routes.profile || (provider === "github" && url.pathname === "/user/emails"))
  ) {
    servePeerProfile(peer, request, response, url);
    return;
  }
  json(response, 404, { error: "unknown_fixture_route" });
}

async function startBrokerFixture(input: { readonly callback: string }, provider: FixtureProvider) {
  const callback = new URL(input.callback);
  assert.equal(callback.protocol, "http:");
  assert.equal(callback.hostname, "127.0.0.1");
  assert.match(
    callback.pathname,
    new RegExp("^/realms/[a-zA-Z0-9_-]+/broker/" + provider + "/endpoint$", "u"),
  );
  assert.equal(callback.search + callback.hash + callback.username + callback.password, "");
  const peer: BrokerPeer = {
    provider,
    callback,
    clientId: provider + "-test-" + randomBytes(12).toString("hex"),
    clientSecret: randomBytes(32).toString("hex"),
    codes: new Map(),
    tokens: new Map(),
    counts: { authorizations: 0, tokens: 0, profiles: 0, emails: 0, jwks: 0 },
    identity: {
      id: peerRoutes[provider].initialId,
      login: provider + "-broker-person",
      name: "Broker Person",
      email: provider + "-broker-person@example.test",
    },
    denyNext: false,
    invalidSignatureNext: false,
    signingKey:
      provider === "github" ? undefined : generateKeyPairSync("rsa", { modulusLength: 2048 }),
  };
  const handler = (request: IncomingMessage, response: ServerResponse) => {
    void handlePeer(peer, request, response).catch(() => {
      json(response, 400, { error: "invalid_fixture_request" });
    });
  };
  const server = createServer(handler);
  const port = await listen(server);
  return {
    handler,
    origin: "http://127.0.0.1:" + port,
    clientId: peer.clientId,
    clientSecret: peer.clientSecret,
    counts: peer.counts,
    setIdentity(next: GithubFixtureIdentity) {
      peer.identity = { ...next };
    },
    denyNextAuthorization() {
      peer.denyNext = true;
    },
    invalidateNextIdentityToken() {
      assert.equal(provider, "google", "Invalid-signature control belongs to Google qualification");
      peer.invalidSignatureNext = true;
    },
    async close(): Promise<void> {
      await closeServer(server);
      peer.codes.clear();
      peer.tokens.clear();
    },
  };
}

/** Local peer; the production GitHub provider supplies all broker behavior. */
export const startGithubBrokerFixture = (input: { readonly callback: string }) =>
  startBrokerFixture(input, "github");

/** Fixed built-in endpoints only; this peer never forwards to an external host. */
async function startFixedEndpointBrokerFixture(
  input: { readonly callback: string },
  provider: "gitlab" | "google",
) {
  const hosts =
    provider === "gitlab"
      ? ["gitlab.com"]
      : ["oauth2.googleapis.com", "openidconnect.googleapis.com", "www.googleapis.com"];
  const directory = await mkdtemp(join(tmpdir(), "identity-" + provider + "-test-"));
  const certificate = join(directory, provider + "-test.pem");
  const privateKey = join(directory, provider + "-test.key");
  let acquiredPeer: Awaited<ReturnType<typeof startBrokerFixture>> | undefined;
  let acquiredTls: ReturnType<typeof createHttpsServer> | undefined;
  let acquiredProxy: Server | undefined;
  const sockets = new Set<Duplex>();
  try {
    await promisify(execFile)(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-noenc",
        "-days",
        "1",
        "-subj",
        "/CN=" + hosts[0],
        "-addext",
        "subjectAltName=" + hosts.map((host) => "DNS:" + host).join(","),
        "-keyout",
        privateKey,
        "-out",
        certificate,
      ],
      { timeout: 15_000, maxBuffer: 131_072 },
    );
    const fixture = await startBrokerFixture(input, provider);
    acquiredPeer = fixture;
    const tls = createHttpsServer(
      { key: await readFile(privateKey), cert: await readFile(certificate) },
      fixture.handler,
    );
    acquiredTls = tls;
    const proxy = createServer((_request, response) => {
      response.writeHead(403);
      response.end();
    });
    acquiredProxy = proxy;
    const tlsPort = await listen(tls);
    proxy.on("connect", (request, socket, head) => {
      if (!hosts.some((host) => request.url === host + ":443") || head.length !== 0) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      const upstream = connect(tlsPort, "127.0.0.1");
      sockets.add(socket);
      sockets.add(upstream);
      socket.once("close", () => {
        sockets.delete(socket);
        upstream.destroy();
      });
      upstream.once("close", () => {
        sockets.delete(upstream);
        socket.destroy();
      });
      socket.once("error", () => {
        upstream.destroy();
      });
      upstream.once("error", () => {
        socket.destroy();
      });
      upstream.once("connect", () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        socket.pipe(upstream).pipe(socket);
      });
    });
    const proxyPort = await listen(proxy);
    const hostPattern = hosts.map((host) => host.replaceAll(".", "[.]")).join("|");
    return {
      ...fixture,
      keycloakEnvironment: {
        KC_TRUSTSTORE_PATHS: certificate,
        KC_SPI_CONNECTIONS_HTTP_CLIENT__DEFAULT__PROXY_MAPPINGS: `^(${hostPattern})$;http://127.0.0.1:${proxyPort}`,
      },
      async close(): Promise<void> {
        for (const socket of sockets) {
          socket.destroy();
        }
        try {
          await Promise.all([closeServer(proxy), closeServer(tls), fixture.close()]);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    for (const socket of sockets) {
      socket.destroy();
    }
    await Promise.allSettled([
      acquiredProxy?.listening === true ? closeServer(acquiredProxy) : Promise.resolve(),
      acquiredTls?.listening === true ? closeServer(acquiredTls) : Promise.resolve(),
      acquiredPeer?.close() ?? Promise.resolve(),
    ]);
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export const startGitlabBrokerFixture = (input: { readonly callback: string }) =>
  startFixedEndpointBrokerFixture(input, "gitlab");

export const startGoogleBrokerFixture = (input: { readonly callback: string }) =>
  startFixedEndpointBrokerFixture(input, "google");

type TlsBrokerFixture = Awaited<ReturnType<typeof startGitlabBrokerFixture>>;

/** Preserve both exact TEST mappings when the fixed-endpoint peers share Keycloak. */
export function keycloakBrokerFixtureEnvironment(fixtures: {
  readonly gitlab?: Pick<TlsBrokerFixture, "keycloakEnvironment">;
  readonly google?: Pick<TlsBrokerFixture, "keycloakEnvironment">;
}) {
  const environments = [
    fixtures.gitlab?.keycloakEnvironment,
    fixtures.google?.keycloakEnvironment,
  ].filter((value) => value !== undefined);
  assert.ok(environments.length > 0, "At least one fixed-endpoint TEST peer is required");
  return {
    KC_TRUSTSTORE_PATHS: environments.map((value) => value.KC_TRUSTSTORE_PATHS).join(","),
    KC_SPI_CONNECTIONS_HTTP_CLIENT__DEFAULT__PROXY_MAPPINGS: environments
      .map((value) => value.KC_SPI_CONNECTIONS_HTTP_CLIENT__DEFAULT__PROXY_MAPPINGS)
      .join(","),
  };
}
