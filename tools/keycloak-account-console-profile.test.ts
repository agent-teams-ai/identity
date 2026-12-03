import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyAccountConsoleProfile,
  loadAccountConsoleProfile,
} from "./keycloak-account-console-profile.js";
import type { RealmAdmin } from "./keycloak-account-console-profile.js";

/**
 * keycloak-account-console-profile.test.ts protects the native console permission
 * ceiling and the finite applier's refusal boundaries. Its independent stock
 * fixture models effective composite roles separately from direct mappings, so
 * inherited account-management authority cannot hide behind narrow direct roles.
 *
 * The fixture records every mutation and preserves completed writes when a later
 * request fails. Tests require a verified desired state to produce no further
 * writes and an interrupted or foreign state to fail before another mutation.
 * These deterministic checks qualify request shape and local refusal behavior;
 * real Account Console, SDK, broker and bearer authorization need the separate
 * disposable native browser execution before any operational qualification claim.
 */

/**
 * fixture builds an independent native Admin model with separately represented
 * direct and effective account-role mappings. Mutations update its persistent
 * state before an injected response failure, allowing the caller to distinguish
 * harmless verification from an uncertain completed effect. Reads return copied
 * representations so later mutations cannot rewrite an earlier baseline through
 * shared object references. The caller inspects the ordered write list; this
 * fixture owns no network listener, credential or external cleanup obligation.
 */
async function fixture(audienceConfig: Record<string, string> = {}) {
  const profile = await loadAccountConsoleProfile();
  const roles = ["manage-account", "view-groups", "manage-account-links", "view-profile"].map(
    (name) => ({ id: name, name, composite: name === "manage-account", clientRole: true }),
  );
  const scope = { id: "basic-id", name: "basic", protocol: "openid-connect" };
  const console = {
    id: "console-id",
    clientId: "account-console",
    enabled: true,
    publicClient: true,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    fullScopeAllowed: false,
    protocol: "openid-connect",
    rootUrl: "${authBaseUrl}",
    baseUrl: "/realms/test/account/",
    redirectUris: ["/realms/test/account/*"],
    webOrigins: [],
    attributes: { "pkce.code.challenge.method": "S256" },
  };
  const account = { id: "account-id", clientId: "account", enabled: true, protocolMappers: [] };
  const audience = {
    id: "audience-id",
    name: "audience resolve",
    protocol: "openid-connect",
    protocolMapper: "oidc-audience-resolve-mapper",
    consentRequired: false,
    config: audienceConfig,
  };
  const state = {
    defaults: [] as unknown[], // Native assigned scope representations.
    direct: roles.slice(0, 2), // Independent stock role representations.
    mappers: [audience] as unknown[], // Complete owned native mapper list.
    inherited: [] as string[], // Effective roles absent from direct mappings.
    writes: [] as { path: string; method: string; body: unknown }[], // Ordered mutation observations.
    failAt: 0, // Zero means no injected response failure.
    foreignScope: false, // Unexpected inherited scope authority control.
  };
  const admin: RealmAdmin = async (path, method = "GET", body) => {
    if (method !== "GET") {
      state.writes.push({ path, method, body: structuredClone(body) });
      if (path.endsWith("/scope-mappings/clients/account-id")) {
        assert.ok(Array.isArray(body));
        if (method === "DELETE") {
          state.direct = [];
        } else {
          const posted: readonly unknown[] = body;
          state.direct = roles.filter((role) =>
            posted.some(
              (value) =>
                typeof value === "object" &&
                value !== null &&
                "name" in value &&
                value.name === role.name,
            ),
          );
        }
      } else if (
        path === "/clients/console-id/default-client-scopes/basic-id" &&
        method === "PUT"
      ) {
        state.defaults = [scope];
      } else if (path === "/clients/console-id/protocol-mappers/models" && method === "POST") {
        state.mappers.push({ ...(body as object), id: "owned-mapper" });
      } else {
        assert.fail("Unexpected mutation outside console subresources");
      }
      // Persisting before the injected failure models response loss rather than a harmless preflight exception; replay must inspect that changed state.
      if (state.failAt === state.writes.length) {
        throw new Error("Injected lost response after persisted mutation");
      }
      return;
    }
    const effective = new Set([...state.direct.map((role) => role.name), ...state.inherited]);
    if (effective.has("manage-account")) {
      effective.add("manage-account-links");
    }
    const views: Record<string, unknown> = {
      "/clients?clientId=account-console": [console],
      "/clients?clientId=account": [account],
      "/clients/console-id": console,
      "/clients/account-id": account,
      "": { accessTokenLifespan: 300 },
      "/clients/console-id/roles": [],
      "/clients/console-id/scope-mappings/realm/composite": [],
      "/client-scopes": [scope],
      "/client-scopes/basic-id/scope-mappings": state.foreignScope
        ? { realmMappings: [{ name: "realm-admin" }] }
        : {},
      "/clients/console-id/default-client-scopes": state.defaults,
      "/clients/console-id/optional-client-scopes": [],
      "/clients/console-id/scope-mappings": {
        clientMappings: { account: { id: "account-id", mappings: state.direct } },
      },
      "/clients/console-id/scope-mappings/clients/account-id": state.direct,
      "/clients/console-id/scope-mappings/clients/account-id/composite": [...effective].map(
        (name) => ({ name }),
      ),
      "/clients/console-id/protocol-mappers/models": state.mappers,
      "/authentication/required-actions": [
        { alias: "idp_link", enabled: true, defaultAction: false, config: {} },
        { alias: "UPDATE_PASSWORD", enabled: true },
      ],
    };
    if (path.startsWith("/clients/account-id/roles/")) {
      return structuredClone(roles.find((role) => role.name === path.split("/").at(-1)));
    }
    assert.ok(Object.hasOwn(views, path), "Unexpected native read");
    return structuredClone(views[path]);
  };
  return { admin, state, profile };
}

// The checked-in profile confines access-token authority to two native account roles.
// An independent expected mapper assertion catches wrong claim placement and ID-token leakage.
void test("account console source profile has exact native self-management ceiling", async () => {
  const profile = await loadAccountConsoleProfile();
  assert.deepEqual(profile.accountRoleScopes, ["manage-account-links", "view-profile"]);
  assert.deepEqual(profile.defaultClientScopes, ["basic"]);
  assert.deepEqual(profile.optionalClientScopes, []);
  assert.deepEqual(profile.protocolMapper, {
    name: "self-account-roles",
    protocol: "openid-connect",
    protocolMapper: "oidc-usermodel-client-role-mapper",
    consentRequired: false,
    config: {
      "usermodel.clientRoleMapping.clientId": "account",
      "claim.name": "resource_access.account.roles",
      "jsonType.label": "String",
      multivalued: "true",
      "access.token.claim": "true",
      "id.token.claim": "false",
      "userinfo.token.claim": "false",
      "introspection.token.claim": "true",
    },
  });
});

// A complete stock console receives four bounded mutations followed by complete readback.
// Repeating qualification against the desired state must verify without any mutation.
void test("account console applies once and verifies without client or action PUT", async () => {
  for (const audienceConfig of [
    {},
    { "access.token.claim": "true", "introspection.token.claim": "true" },
  ]) {
    const { admin, state } = await fixture(audienceConfig);
    assert.equal(await applyAccountConsoleProfile(admin), "created");
    assert.deepEqual(
      state.writes.map(({ path, method }) => [method, path]),
      [
        ["DELETE", "/clients/console-id/scope-mappings/clients/account-id"],
        ["POST", "/clients/console-id/scope-mappings/clients/account-id"],
        ["PUT", "/clients/console-id/default-client-scopes/basic-id"],
        ["POST", "/clients/console-id/protocol-mappers/models"],
      ],
    );
    assert.equal(await applyAccountConsoleProfile(admin), "verified");
    assert.equal(state.writes.length, 4);
  }
});

// Narrow direct mappings can still inherit manage-account through another composite.
// That unexpected effective privilege must fail before any attempted corrective write.
void test("account console refuses inherited own management privilege", async () => {
  const { admin, state, profile } = await fixture();
  await applyAccountConsoleProfile(admin);
  state.inherited = ["manage-account"];
  state.writes = [];
  assert.deepEqual(state.direct.map((role) => role.name).toSorted(), profile.accountRoleScopes);
  await assert.rejects(applyAccountConsoleProfile(admin), /requires reconciliation/u);
  assert.equal(state.writes.length, 0);
});

// A lost response leaves the persisted first removal visible to the next invocation.
// The applier refuses that partial state without replaying any completed mutation.
void test("account console preserves and refuses an uncertain partial outcome", async () => {
  const { admin, state } = await fixture();
  state.failAt = 1;
  await assert.rejects(applyAccountConsoleProfile(admin), /lost response/u);
  assert.equal(state.writes.length, 1);
  assert.deepEqual(state.direct, []);
  await assert.rejects(applyAccountConsoleProfile(admin), /requires reconciliation/u);
  assert.equal(state.writes.length, 1);
});

// An assigned basic scope with additional role mappings would bypass the intended ceiling.
// Unknown scope authority is rejected before removing or adding any console mapping.
void test("account console refuses privileges contributed by the basic scope", async () => {
  const { admin, state } = await fixture();
  state.foreignScope = true;
  await assert.rejects(applyAccountConsoleProfile(admin), /Basic must not contribute/u);
  assert.equal(state.writes.length, 0);
});
