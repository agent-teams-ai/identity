import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { chromium, type Browser, type Page, type Response as PlaywrightResponse } from "playwright";
import type { RealmAdmin } from "./keycloak-account-console-profile.js";
import type { startGithubBrokerFixture } from "./keycloak-social-fixture.js";

/**
 * keycloak-account-console.browser.ts exercises the shipped Account Console and
 * bundled keycloak-js SDK through a declared Playwright SDK matching the
 * consumer's exact pin and already installed Chromium distribution.
 * A fresh browser authenticates the previously mail-verified Google owner,
 * cancels one native linking confirmation, then confirms controlled GitHub proof.
 * Administrative calls observe bindings; native AIA owns federation mutations.
 *
 * Only the disposable loopback realm and existing OAuth peers are accepted.
 * Tokens remain in memory for subject, audience, role and deadline assertions.
 * The narrow bearer must be denied native unlink and credential deletion. This
 * establishes the selected console rights, not a global required-action sandbox:
 * other native AIAs and the unchanged account client retain their own contracts.
 */

/** Fixture represents the existing controlled provider's public qualification seam. */
type Fixture = Awaited<ReturnType<typeof startGithubBrokerFixture>>;

/** object validates a JSON object before inspecting native response claims. */
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * consumerChromium checks the declared SDK against the qualified consumer pin.
 * Both packages come from their normal frozen lockfiles, while the owning CI job
 * reuses the consumer's already installed Chromium without downloading another browser.
 */
async function consumerChromium(): Promise<typeof chromium> {
  const repository = process.env.GETTOK_NATIVE_REPOSITORY;
  assert.ok(typeof repository === "string" && isAbsolute(repository));
  const root = resolve(repository, "frontend");
  const manifest: unknown = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  const installed: unknown = JSON.parse(
    await readFile(resolve(root, "node_modules/playwright/package.json"), "utf8"),
  );
  assert.ok(object(manifest) && object(manifest.devDependencies) && object(installed));
  assert.equal(
    installed.version,
    manifest.devDependencies.playwright,
    "Consumer pinned browser SDK required",
  );
  const identityInstalled: unknown = JSON.parse(
    await readFile("node_modules/playwright/package.json", "utf8"),
  );
  assert.ok(object(identityInstalled));
  assert.equal(
    identityInstalled.version,
    installed.version,
    "Declared SDK must match the qualified consumer browser pin",
  );
  return chromium;
}

/**
 * consoleCredential verifies the actual shipped SDK's returned access token.
 * Bytes remain in memory. Exact subject, account audience and two-role ceiling
 * are required independently of the configured native Admin representations.
 */
async function consoleCredential(response: PlaywrightResponse, subject: string): Promise<string> {
  assert.equal(response.status(), 200);
  const body: unknown = await response.json();
  assert.ok(object(body) && typeof body.access_token === "string");
  const encoded = body.access_token.split(".");
  assert.equal(encoded.length, 3);
  const claims: unknown = JSON.parse(Buffer.from(encoded[1]!, "base64url").toString("utf8"));
  assert.ok(
    object(claims) && object(claims.resource_access) && object(claims.resource_access.account),
  );
  assert.equal(claims.sub, subject);
  assert.equal(claims.azp, "account-console");
  assert.deepEqual(Array.isArray(claims.aud) ? claims.aud : [claims.aud], ["account"]);
  assert.deepEqual(Object.keys(claims.resource_access), ["account"]);
  assert.ok(Array.isArray(claims.resource_access.account.roles));
  const accountRoles: unknown[] = claims.resource_access.account.roles;
  assert.ok(accountRoles.every((role) => typeof role === "string"));
  assert.deepEqual(accountRoles.toSorted(), ["manage-account-links", "view-profile"]);
  assert.equal(claims.realm_access, undefined);
  assert.ok(
    typeof claims.exp === "number" &&
      typeof claims.iat === "number" &&
      claims.exp - claims.iat <= 300,
  );
  assert.ok(typeof claims.auth_time === "number" && Date.now() / 1_000 - claims.auth_time <= 300);
  assert.ok(typeof claims.scope === "string" && !claims.scope.includes("identity."));
  return body.access_token;
}

/**
 * observeNativeFacts records bounded browser outcomes for a failed native login.
 * Only exact provider endpoint statuses, coarse document categories and error
 * counts are retained; response bodies, messages and signed URL values remain
 * private. The caller reads these observations before joining browser shutdown.
 *
 * Token status distinguishes a missing SDK exchange from an HTTP refusal, while
 * document phase and the code-presence flag separate the broker callback from
 * the console callback. These observations describe the stopped boundary and
 * never replace token, subject, role or native binding assertions.
 */
function observeNativeFacts(page: Page, issuer: URL) {
  const tokenStatuses: number[] = [];
  const upstreamStatuses: number[] = [];
  const consoleCategories = new Set<string>();
  const networkErrors = new Map<string, "loopback" | "upstream" | "unknown">();
  // recordNetworkFailure retains only an engine error identifier and destination class; browser message text and addresses remain private.
  const recordNetworkFailure = (
    text: string | undefined,
    destination: string | undefined,
  ): void => {
    const code = text?.match(/net::ERR_[A-Z_]{1,64}\b/u)?.[0];
    // A retained prefix of distinct engine failures prevents repeated SDK requests from expanding the private qualification's safe diagnostic record.
    if (code === undefined || networkErrors.size >= 8) {
      return;
    }
    const loopback =
      destination !== undefined &&
      /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/u.test(destination);
    networkErrors.set(
      code,
      loopback ? "loopback" : destination?.startsWith("http") === true ? "upstream" : "unknown",
    );
  };
  let pageErrors = 0;
  let consoleErrors = 0;
  let assetFailures = 0;
  let documentPhase = "unobserved";
  let authorizationCodeReturned = false;
  page.on("pageerror", () => {
    pageErrors += 1;
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors += 1;
      const text = message.text();
      const category = /Content Security Policy|Content-Security-Policy/iu.test(text)
        ? "csp"
        : /Mixed Content:/iu.test(text)
          ? "mixed-content"
          : /blocked by CORS policy|Cross-Origin Request Blocked/iu.test(text)
            ? "cors"
            : /more-private address space|local network access|private network access/iu.test(text)
              ? "local-network"
              : "other";
      consoleCategories.add(category);
      recordNetworkFailure(text, message.location().url);
    }
  });
  page.on("requestfailed", (request) => {
    recordNetworkFailure(request.failure()?.errorText, request.url());
  });
  page.on("response", (response) => {
    const location = new URL(response.url());
    // Bound the synthetic upstream status prefix as well, so repeated browser navigation cannot expand the safe failure record.
    if (
      location.origin === "https://accounts.google.com" &&
      location.pathname === "/o/oauth2/v2/auth" &&
      upstreamStatuses.length < 8
    ) {
      upstreamStatuses.push(response.status());
    }
    if (location.origin !== issuer.origin) {
      return;
    }
    if (/\/protocol\/openid-connect\/token\/?$/u.test(location.pathname)) {
      // A small retained status prefix distinguishes a missing exchange from repeated failures without allowing SDK retries to expand diagnostic output indefinitely.
      if (tokenStatuses.length < 8) {
        tokenStatuses.push(response.status());
      }
    }
    if (location.pathname.startsWith("/resources/") && response.status() >= 400) {
      assetFailures += 1;
    }
  });
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) {
      return;
    }
    const location = new URL(frame.url());
    documentPhase =
      location.origin !== issuer.origin
        ? "upstream"
        : location.pathname.startsWith(issuer.pathname + "/account/")
          ? "account"
          : location.pathname.startsWith(issuer.pathname + "/login-actions/")
            ? "required-action"
            : location.pathname.startsWith(issuer.pathname + "/broker/")
              ? "broker"
              : "provider";
    if (
      location.origin === issuer.origin &&
      location.pathname.startsWith(issuer.pathname + "/account/") &&
      location.searchParams.has("code")
    ) {
      authorizationCodeReturned = true;
    }
  });
  return () => ({
    tokenStatuses,
    upstreamStatuses,
    networkErrors: [...networkErrors].map(([code, destination]) => ({ code, destination })),
    pageErrors,
    consoleErrors,
    consoleCategories: [...consoleCategories],
    assetFailures,
    documentPhase,
    authorizationCodeReturned,
  });
}

/**
 * consolePage opens the shipped console's isolated browser document and observes
 * its native AIA callback status without retaining signed authorization URLs.
 * The caller owns the browser and must join its shutdown after every outcome.
 *
 * Chromium routes the initial request rather than its redirect hops. The native
 * broker GET therefore uses the shared browser request context, retaining its
 * response cookies before following its exact Google Location as a new navigation.
 * Google authorization alone reaches the existing controlled peer. Its validated
 * callback is followed once in this same context after an inert upstream document.
 * Keycloak performs the actual provider token, signing-key and identity exchanges,
 * and the bundled SDK owns its grant.
 * The returned status reader observes committed top-level native callbacks,
 * while clearing it separates cancellation from the next confirmed transaction.
 */
async function consolePage(browser: Browser, google: Fixture, issuer: URL) {
  const context = await browser.newContext({ locale: "en-US" });
  let googleAuthorization: URL | undefined;
  let googleCallback: URL | undefined;
  let googleTransport = "unobserved";
  let googleContinuation = "unobserved";
  // Chromium routing handles the initial request, not its redirect hops; preserve the native broker response's shared cookies and follow its exact Google Location as a separate navigation.
  await context.route(issuer.href + "/broker/google/login**", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    // The pinned OAuth broker's performLogin returns Response.seeOther; require its native 303 before preserving the opaque Google redirect in this context.
    assert.equal(response.status(), 303);
    const location = response.headers()["location"];
    assert.ok(location !== undefined && googleAuthorization === undefined);
    const authorization = new URL(location);
    assert.equal(authorization.origin, "https://accounts.google.com");
    assert.equal(authorization.pathname, "/o/oauth2/v2/auth");
    googleAuthorization = authorization;
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: { "cache-control": "no-store" },
      body: "<!doctype html><title>Controlled OAuth transport</title>",
    });
  });
  await context.route("https://accounts.google.com/o/oauth2/v2/auth**", async (route) => {
    googleTransport = "intercepted";
    const original = new URL(route.request().url());
    assert.equal(original.origin, "https://accounts.google.com");
    assert.equal(original.pathname, "/o/oauth2/v2/auth");
    assert.ok(
      route.request().isNavigationRequest(),
      "Controlled Google authorization is a browser navigation",
    );
    const response = await route.fetch({
      url: google.origin + original.pathname + original.search,
      maxRedirects: 0,
    });
    googleTransport = "peer-response";
    assert.equal(
      response.status(),
      302,
      "Controlled Google authorization returns a native callback redirect",
    );
    const location = response.headers()["location"];
    assert.ok(location !== undefined);
    const callback = new URL(location);
    assert.ok(
      callback.origin === issuer.origin &&
        callback.pathname === issuer.pathname + "/broker/google/endpoint",
      "Controlled Google redirect targets the fixed native broker callback",
    );
    assert.ok(googleCallback === undefined, "One controlled Google callback is pending");
    googleCallback = callback;
    googleTransport = "validated-callback";
    // Keep the artificial upstream document inert; the caller follows this peer-issued callback once in the same browser context, without changing its opaque proof.
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: { "cache-control": "no-store" },
      body: "<!doctype html><title>Controlled OAuth peer</title>",
    });
    googleTransport = "inert-fulfilled";
  });
  const page = await context.newPage();
  // Bound each UI action within the native qualification deadline so a stalled document cannot hide its failure phase.
  page.setDefaultTimeout(15_000);
  let actionStatus: string | undefined;
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) {
      return;
    }
    const location = new URL(frame.url());
    if (
      location.origin === issuer.origin &&
      location.pathname.startsWith(issuer.pathname + "/account/")
    ) {
      const status = location.searchParams.get("kc_action_status");
      if (status !== null) {
        actionStatus = status;
      }
    }
  });
  const facts = observeNativeFacts(page, issuer);
  return {
    page,
    actionStatus: () => actionStatus,
    clearAction: () => {
      actionStatus = undefined;
    },
    observations: () => ({ ...facts(), googleTransport, googleContinuation }),
    followGoogleCallback: async () => {
      googleContinuation = "awaiting-document";
      // The native broker hop completes before consuming its Google authorization URL; the peer's callback then remains bound to this browser's existing storage.
      await page.waitForURL(issuer.href + "/broker/google/login**");
      assert.ok(googleAuthorization !== undefined);
      const authorization = googleAuthorization;
      googleAuthorization = undefined;
      await page.goto(authorization.href);
      assert.ok(googleCallback !== undefined, "Controlled Google issued its native callback");
      const callback = googleCallback;
      // Consume the harness continuation before navigation; a failed browser response must not automatically replay an upstream one-use authorization code.
      googleCallback = undefined;
      googleContinuation = "following-callback";
      await page.goto(callback.href);
      googleContinuation = "callback-loaded";
    },
  };
}

/**
 * ordinaryCollision requires the real browser's same-email GitHub enrollment refusal.
 * It uses a separate product-client authorization transaction; it neither exchanges
 * a product credential nor initiates the native explicit linking action.
 */
async function ordinaryCollision(page: Page, issuer: URL): Promise<void> {
  const verifier = randomBytes(48).toString("base64url");
  const collision = new URL(issuer.href + "/protocol/openid-connect/auth");
  collision.search = new URLSearchParams({
    client_id: "gettok-test-bff",
    redirect_uri: "http://127.0.0.1:18181/callback",
    response_type: "code",
    scope: "openid email profile",
    state: randomBytes(24).toString("base64url"),
    nonce: randomBytes(24).toString("base64url"),
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    kc_idp_hint: "github",
  }).toString();
  assert.equal(
    (await page.goto(collision.href))?.status(),
    409,
    "Ordinary same-email GitHub brokerage refuses auto-link",
  );
}

/**
 * closeBrowser joins owned shutdown while suppressing credential-bearing SDK diagnostics.
 * Cleanup failure remains fatal to the caller and reports one fixed message
 * instead of exposing browser URLs, captured request details or native state.
 */
async function closeBrowser(browser: Browser): Promise<void> {
  try {
    await browser.close();
  } catch {
    throw new Error("Native Account Console browser cleanup failed");
  }
}

/**
 * rejectProtectedMutation requires native unlink and credential-deletion permission refusals.
 * The caller supplies the tested console bearer for this disposable realm only;
 * response bodies are closed without logging credentials or native error payloads.
 */
async function rejectProtectedMutation(issuer: URL, token: string): Promise<void> {
  for (const path of [
    "/linked-accounts/github",
    "/credentials/nonexistent-qualification-credential",
  ]) {
    const denied: Response = await fetch(issuer.href + "/account" + path, {
      method: "DELETE",
      redirect: "error",
      // AccountLoader selects its REST resource only for explicit JSON negotiation; the default wildcard Accept selects the HTML console instead.
      headers: { authorization: "Bearer " + token, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(denied.status, 403, "Narrow console bearer cannot unlink or delete credentials");
    await denied.body?.cancel();
  }
}

/**
 * qualificationFailure retains a finite native phase and owned source location.
 * Its caller must keep the original SDK exception private because browser errors
 * can include signed URLs or credentials. Unknown error types remain a fixed label.
 */
function qualificationFailure(error: unknown, phase: string): Error {
  // Only the owned source line and finite error kind survive; SDK messages can contain signed action URLs or credentials.
  const line =
    error instanceof Error
      ? error.stack?.match(/keycloak-account-console\.browser\.(?:ts|js):(\d+):\d+/u)?.[1]
      : undefined;
  const kind =
    error instanceof assert.AssertionError
      ? "assertion"
      : error instanceof Error && error.name === "TimeoutError"
        ? "timeout"
        : "native-error";
  return new Error(
    "Native Account Console qualification failed at " +
      phase +
      "; " +
      kind +
      "; source-line=" +
      (line ?? "unknown"),
  );
}

/**
 * reportNativeFailure emits only the fixed observations for this disposable case.
 * The caller retains the original exception privately and supplies already-bound
 * fixture peers; their synthetic exchange counters contain no identities or credentials.
 */
function reportNativeFailure(
  phase: string,
  observations: ReturnType<typeof observeNativeFacts> | undefined,
  google: Fixture,
  github: Fixture,
): void {
  process.stderr.write(
    JSON.stringify({
      nativeAccountConsoleFailure: phase,
      ...observations?.(),
      googleAuthorizations: google.counts.authorizations,
      googleTokens: google.counts.tokens,
      githubAuthorizations: github.counts.authorizations,
      githubTokens: github.counts.tokens,
    }) + "\n",
  );
}

/**
 * qualifyAccountConsoleLinking executes the shipped Console and native linking AIA.
 * The caller temporarily enables the two disposable brokers with actual fixture
 * credentials and preserves configuration for cleanup. Administrative calls here
 * observe users only; the browser owns every link, without admin federation writes.
 *
 * Same-email ordinary brokerage must fail before fresh Google owner proof. Native
 * confirmation cancellation preserves the single binding; confirmed GitHub proof
 * must retain that subject and yield both bindings. Bearer refusal checks then
 * establish that this console cannot unlink or delete a credential. Browser
 * shutdown is joined after every outcome, including a failed qualification.
 */
export async function qualifyAccountConsoleLinking(input: {
  readonly issuer: URL; // Pinned disposable provider issuer.
  readonly admin: RealmAdmin; // Read-only native user observations.
  readonly google: Fixture; // Controlled existing-owner OAuth peer.
  readonly github: Fixture; // Controlled new-provider OAuth peer.
}): Promise<void> {
  let phase = "preflight";
  let observations: ReturnType<typeof observeNativeFacts> | undefined;
  const { issuer, admin, google, github } = input;
  assert.equal(issuer.href, "http://127.0.0.1:18080/realms/identity-test");
  const users = await admin("/users?email=google-verify-email%40example.test&exact=true");
  assert.ok(Array.isArray(users) && users.length === 1 && object(users[0]));
  const owner = users[0];
  assert.equal(typeof owner.id, "string");
  assert.equal(owner.emailVerified, true, "Existing Google owner completed real verification mail");
  const subject = owner.id as string;
  const bindingPath = "/users/" + subject + "/federated-identity";
  const before = await admin(bindingPath);
  assert.ok(
    Array.isArray(before) &&
      before.length === 1 &&
      object(before[0]) &&
      before[0].identityProvider === "google",
  );
  google.setIdentity({
    id: 53003,
    login: "google-verify-email",
    name: "VerifyEmail",
    email: "google-verify-email@example.test",
  });
  github.setIdentity({
    id: 54003,
    login: "explicit-link-owner",
    name: "Explicit Link",
    email: "google-verify-email@example.test",
  });
  const browserType = await consumerChromium();
  const executablePath = process.env.GETTOK_NATIVE_BROWSER_EXECUTABLE;
  const browser = await browserType.launch({
    headless: true,
    ...(executablePath === undefined ? {} : { executablePath }),
  });
  try {
    const prepared = await consolePage(browser, google, issuer);
    observations = prepared.observations;
    const { page, actionStatus, clearAction, followGoogleCallback } = prepared;
    phase = "ordinary-collision";
    await ordinaryCollision(page, issuer);
    assert.deepEqual(await admin(bindingPath), before);
    // tokenResponse observes the bundled SDK exchange without issuing a replacement authorization request or exposing the returned credential.
    const tokenResponse = () =>
      page.waitForResponse(
        (response) =>
          response.url() === issuer.href + "/protocol/openid-connect/token" &&
          response.status() === 200,
      );
    await page.goto(issuer.href + "/account/");
    const googleBefore = google.counts.tokens;
    phase = "fresh-google";
    const [firstToken] = await Promise.all([
      tokenResponse(),
      page.locator("#social-google").click().then(followGoogleCallback),
    ]);
    phase = "console-token-contract";
    let token = await consoleCredential(firstToken, subject);
    assert.equal(
      google.counts.tokens,
      googleBefore + 1,
      "Fresh controlled Google owner proof precedes Link",
    );
    phase = "console-navigation";
    // The shipped navigation expands only the active group initially; personal-info landing keeps Account security collapsed until the owner opens it.
    await page.getByRole("button", { name: "Account security", exact: true }).click();
    await page.getByRole("link", { name: "Linked accounts", exact: true }).click();
    phase = "unlinked-provider-render";
    await page.locator("#github-idp-link").waitFor({ state: "visible" });
    phase = "native-cancel";
    const githubBeforeCancel = github.counts.tokens;
    await page.locator("#github-idp-link").click();
    await page.locator("#kc-link-text").waitFor({ state: "visible" });
    const [cancelToken] = await Promise.all([tokenResponse(), page.locator("#kc-cancel").click()]);
    token = await consoleCredential(cancelToken, subject);
    assert.equal(
      actionStatus(),
      "cancelled",
      "Actual native AIA cancellation reaches the shipped SDK",
    );
    await page.locator("#github-idp-link").waitFor({ state: "visible" });
    assert.equal(
      github.counts.tokens,
      githubBeforeCancel,
      "Native confirm cancellation never starts new-provider proof",
    );
    assert.deepEqual(
      await admin(bindingPath),
      before,
      "Cancel preserves the original Google binding only",
    );
    await page.locator("#github-idp-link").click();
    await page.locator("#kc-link-text").waitFor({ state: "visible" });
    phase = "confirmed-link";
    clearAction();
    const [linkedToken] = await Promise.all([
      tokenResponse(),
      page.locator("#kc-continue").click(),
    ]);
    token = await consoleCredential(linkedToken, subject);
    assert.equal(actionStatus(), "success", "Actual native AIA success reaches the shipped SDK");
    await page.locator("#github-idp-unlink").waitFor({ state: "visible" });
    assert.equal(
      github.counts.tokens,
      githubBeforeCancel + 1,
      "Confirmed native AIA performs actual controlled GitHub proof",
    );
    const bindings = await admin(bindingPath);
    assert.ok(Array.isArray(bindings) && bindings.every(object));
    const aliases: unknown[] = bindings.map((binding) => binding.identityProvider);
    assert.ok(aliases.every((alias) => typeof alias === "string"));
    assert.deepEqual(aliases.toSorted(), ["github", "google"]);
    phase = "permission-ceiling";
    await rejectProtectedMutation(issuer, token);
    assert.deepEqual(await admin(bindingPath), bindings);
    const unchanged = await admin("/users/" + subject);
    assert.ok(object(unchanged) && unchanged.id === subject && unchanged.emailVerified === true);
    process.stdout.write(
      JSON.stringify({
        nativeAccountConsoleLinking: "passed",
        ordinaryCollision: true,
        freshGoogle: true,
        nativeConfirm: true,
        cancelWithoutLink: true,
        sameSubjectTwoBindings: true,
        exactRoleAudienceCeiling: true,
        unlinkAndCredentialDeletionDenied: true,
        externalOAuth: "not-qualified",
      }) + "\n",
    );
  } catch (error: unknown) {
    reportNativeFailure(phase, observations, google, github);
    throw qualificationFailure(error, phase);
  } finally {
    // Joining the owned browser prevents a rejected assertion from leaving authentication or provider requests running against later fixtures.
    await closeBrowser(browser);
  }
}
