import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { RealmAdmin } from "./keycloak-account-console-profile.js";
import type { startGithubBrokerFixture } from "./keycloak-social-fixture.js";

/**
 * keycloak-account-console.browser.ts exercises the shipped Account Console and
 * bundled keycloak-js SDK through the consumer's existing pinned Playwright.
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

/** NativeLocator describes existing Playwright methods used on shipped native controls. */
interface NativeLocator {
  readonly click: () => Promise<void>; // Click the actual rendered native control through the existing SDK.
  readonly waitFor: (options: { state: "visible" }) => Promise<void>; // Require the shipped native element to become visibly rendered.
}

/** NativeResponse describes the existing browser's private native network response. */
interface NativeResponse {
  readonly url: () => string; // Return the observed native request destination without logging its value.
  readonly status: () => number; // Return the actual native response status for explicit qualification assertions.
  readonly json: () => Promise<unknown>; // Parse the private native response before field-specific boundary validation.
}

/** NativeFrame exposes the existing browser's committed document navigation observation. */
interface NativeFrame {
  readonly url: () => string; // Return committed document location for in-memory action outcome inspection.
}

/** NativePage describes the existing browser SDK subset needed for qualification. */
interface NativePage {
  readonly mainFrame: () => NativeFrame; // Identify the top-level document that receives the native AIA callback.
  readonly on: (event: "framenavigated", listener: (frame: NativeFrame) => void) => void; // Observe committed native callbacks without retaining their signed query values.
  readonly goto: (url: string) => Promise<NativeResponse | null>; // Navigate real documents through redirects to the shipped native interface.
  readonly locator: (selector: string) => NativeLocator; // Select the shipped native control using its source-owned stable identifier.
  readonly getByRole: (role: string, options: { name: string; exact: boolean }) => NativeLocator; // Select rendered native navigation by its accessible role and name.
  readonly waitForResponse: (
    predicate: (response: NativeResponse) => boolean,
  ) => Promise<NativeResponse>; // Observe the actual bundled SDK exchange through the existing browser.
  readonly setDefaultTimeout: (milliseconds: number) => void; // Bound individual browser actions without altering native token freshness policy.
}

/** NativeRoute describes existing request interception for controlled Google authorization. */
interface NativeRoute {
  readonly request: () => { readonly url: () => string }; // Read the original browser authorization destination before exact peer matching.
  readonly fetch: (options: { url: string; maxRedirects: number }) => Promise<NativeResponse>; // Request the local controlled peer without following its native callback redirect.
  readonly fulfill: (options: { response: NativeResponse }) => Promise<void>; // Return the controlled peer response through the actual browser navigation.
}

/** NativeBrowser owns the existing Playwright process and isolated browser context. */
interface NativeBrowser {
  readonly newContext: (options: { locale: string }) => Promise<{
    readonly newPage: () => Promise<NativePage>; // Open an isolated document within the owned native browser context.
    readonly route: (
      pattern: string,
      handler: (route: NativeRoute) => Promise<void>,
    ) => Promise<void>; // Map only exact controlled authorization requests through the existing SDK.
  }>;
  readonly close: () => Promise<void>; // Join the owned browser shutdown before native fixture cleanup continues.
}

/** NativeChromium describes the consumer runtime's existing pinned browser launcher. */
interface NativeChromium {
  readonly launch: (options: {
    headless: boolean;
    executablePath?: string;
  }) => Promise<NativeBrowser>; // Start the installed native browser process owned by this qualification.
}

/** object validates a JSON object before inspecting native response claims. */
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * consumerChromium loads the same pinned Playwright bytes as the GetTok browser.
 * The owning CI job installs that dependency from its frozen consumer lockfile.
 * Its version and callable launcher are checked before using the SDK subset.
 */
async function consumerChromium(): Promise<NativeChromium> {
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
  const runtime: unknown = await import(
    pathToFileURL(resolve(root, "node_modules/playwright/index.mjs")).href
  );
  assert.ok(
    object(runtime) && object(runtime.chromium) && typeof runtime.chromium.launch === "function",
  );
  // The installed SDK owns these methods; this structural type names its used public API without adding another browser implementation or dependency.
  return runtime.chromium as unknown as NativeChromium;
}

/**
 * consoleCredential verifies the actual shipped SDK's returned access token.
 * Bytes remain in memory. Exact subject, account audience and two-role ceiling
 * are required independently of the configured native Admin representations.
 */
async function consoleCredential(response: NativeResponse, subject: string): Promise<string> {
  assert.equal(response.status(), 200);
  const body = await response.json();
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
 * consolePage opens the shipped console's isolated browser document and observes
 * its native AIA callback status without retaining signed authorization URLs.
 * The caller owns the browser and must join its shutdown after every outcome.
 *
 * Google authorization alone is fulfilled by the existing controlled peer;
 * Keycloak still performs the provider token and identity exchanges itself.
 * The returned status reader observes committed top-level native callbacks,
 * while clearing it separates cancellation from the next confirmed transaction.
 */
async function consolePage(browser: NativeBrowser, google: Fixture, issuer: URL) {
  const context = await browser.newContext({ locale: "en-US" });
  await context.route("https://accounts.google.com/o/oauth2/v2/auth**", async (route) => {
    const original = new URL(route.request().url());
    assert.equal(original.origin, "https://accounts.google.com");
    assert.equal(original.pathname, "/o/oauth2/v2/auth");
    const response = await route.fetch({
      url: google.origin + original.pathname + original.search,
      maxRedirects: 0,
    });
    await route.fulfill({ response });
  });
  const page = await context.newPage();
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
  return {
    page,
    actionStatus: () => actionStatus,
    clearAction: () => {
      actionStatus = undefined;
    },
  };
}

/**
 * ordinaryCollision requires the real browser's same-email GitHub enrollment refusal.
 * It uses a separate product-client authorization transaction; it neither exchanges
 * a product credential nor initiates the native explicit linking action.
 */
async function ordinaryCollision(page: NativePage, issuer: URL): Promise<void> {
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
async function closeBrowser(browser: NativeBrowser): Promise<void> {
  try {
    await browser.close();
  } catch {
    throw new Error("Native Account Console browser cleanup failed");
  }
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
  const chromium = await consumerChromium();
  const executablePath = process.env.GETTOK_NATIVE_BROWSER_EXECUTABLE;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath === undefined ? {} : { executablePath }),
  });
  try {
    const { page, actionStatus, clearAction } = await consolePage(browser, google, issuer);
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
      page.locator("#social-google").click(),
    ]);
    let token = await consoleCredential(firstToken, subject);
    assert.equal(
      google.counts.tokens,
      googleBefore + 1,
      "Fresh controlled Google owner proof precedes Link",
    );
    await page.getByRole("link", { name: "Linked accounts", exact: true }).click();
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
    for (const path of [
      "/linked-accounts/github",
      "/credentials/nonexistent-qualification-credential",
    ]) {
      const denied: Response = await fetch(issuer.href + "/account" + path, {
        method: "DELETE",
        redirect: "error",
        headers: { authorization: "Bearer " + token },
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(denied.status, 403, "Narrow console bearer cannot unlink or delete credentials");
      await denied.body?.cancel();
    }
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
  } catch {
    // Browser diagnostics can include action URLs or codes; retain only the fixed qualification phase when reporting a failure.
    throw new Error("Native Account Console qualification failed at " + phase);
  } finally {
    // Joining the owned browser prevents a rejected assertion from leaving authentication or provider requests running against later fixtures.
    await closeBrowser(browser);
  }
}
