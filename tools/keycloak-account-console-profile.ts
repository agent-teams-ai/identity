import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * keycloak-account-console-profile.ts applies the bounded native self-linking
 * profile to an existing Keycloak account console through a caller-owned Admin
 * transport. Only the console's default scope, direct account-role scope mappings
 * and one client-owned access-token mapper change. The account resource client,
 * user roles, providers, required actions and realm authentication policy remain
 * owned by their existing configuration; this module never writes those resources.
 *
 * A complete stock or complete desired state is required before mutation. Unknown
 * roles, inherited privileges and interrupted intermediate states require operator
 * reconciliation, while a desired state verifies without writes. Readback compares
 * the untouched account client, required actions and console properties as well as
 * the exact effective role ceiling. The caller owns credentials, serialization,
 * durable operation intent and response-loss recovery; failures never trigger a
 * retry inside this module.
 */

/** RealmAdmin is the caller's authenticated, realm-bound native REST transport. */
export type RealmAdmin = (path: string, method?: string, body?: unknown) => Promise<unknown>;

/** JsonObject represents a validated native representation before field-specific checks. */
type JsonObject = Record<string, unknown>;

/** AccountConsoleProfile holds the source-owned scope and mapper configuration. */
export interface AccountConsoleProfile {
  readonly clientId: "account-console"; // Existing native console identifier.
  readonly defaultClientScopes: readonly string[]; // Assigned native scope names.
  readonly optionalClientScopes: readonly string[]; // Permitted requested optional scopes.
  readonly accountRoleScopes: readonly string[]; // Effective account permission ceiling.
  readonly protocolMapper: JsonObject; // Client-owned access-token role mapper.
}

/** ConsoleState retains identifiers and complete baselines across the bounded writes. */
interface ConsoleState {
  readonly kind: "stock" | "desired"; // Complete observed configuration state.
  readonly console: JsonObject; // Original native console representation.
  readonly account: JsonObject; // Untouched account resource representation.
  readonly basic: JsonObject; // Existing default scope representation.
  readonly actions: unknown; // Unchanged enabled native actions.
  readonly linkConfig: unknown; // Unchanged native freshness configuration.
  readonly audience: JsonObject; // Untouched existing audience mapper configuration.
  readonly directRoles: readonly JsonObject[]; // Direct account scope representations.
  readonly desiredRoles: readonly JsonObject[]; // Existing native role representations.
}

/** object accepts native JSON objects and rejects arrays or null values. */
function object(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** objects validates each native list entry before consumers inspect its fields. */
function objects(value: unknown): JsonObject[] {
  assert.ok(Array.isArray(value) && value.every(object), "Native representation list required");
  return value;
}

/** names extracts sorted identifiers while refusing missing and duplicate native names. */
function names(value: unknown): string[] {
  const result = objects(value)
    .map((item) => {
      assert.equal(typeof item.name, "string", "Native name required");
      return item.name as string;
    })
    .toSorted();
  assert.equal(new Set(result).size, result.length, "Duplicate native names refused");
  return result;
}

/** identifier returns one path-safe native identifier without accepting arbitrary path input. */
function identifier(value: JsonObject): string {
  assert.ok(typeof value.id === "string" && /^[a-zA-Z0-9_-]+$/u.test(value.id));
  return value.id;
}

/**
 * mapper compares protocol configuration while excluding its generated native ID.
 * The caller separately owns client identity; every other mapper field remains
 * present so unexpected configuration cannot disappear during readback equality.
 */
function mapper(value: JsonObject): JsonObject {
  const { id: ignoredId, ...configuration } = value;
  void ignoredId;
  return configuration;
}

/**
 * loadAccountConsoleProfile validates the checked-in native policy before use.
 * The file owns the mapper representation; fixed scope and role ceilings prevent
 * accidental policy expansion from becoming an accepted operator input.
 */
export async function loadAccountConsoleProfile(): Promise<AccountConsoleProfile> {
  const value: unknown = JSON.parse(
    await readFile("deploy/keycloak/account-console-profile.json", "utf8"),
  );
  assert.ok(object(value));
  assert.deepEqual(Object.keys(value).toSorted(), [
    "accountRoleScopes",
    "clientId",
    "defaultClientScopes",
    "optionalClientScopes",
    "protocolMapper",
  ]);
  assert.equal(value.clientId, "account-console");
  assert.deepEqual(value.defaultClientScopes, ["basic"]);
  assert.deepEqual(value.optionalClientScopes, []);
  assert.deepEqual(value.accountRoleScopes, ["manage-account-links", "view-profile"]);
  assert.ok(object(value.protocolMapper) && object(value.protocolMapper.config));
  assert.equal(value.protocolMapper.name, "self-account-roles");
  assert.equal(value.protocolMapper.protocol, "openid-connect");
  assert.equal(value.protocolMapper.protocolMapper, "oidc-usermodel-client-role-mapper");
  assert.equal(value.protocolMapper.consentRequired, false);
  assert.deepEqual(value.protocolMapper.config, {
    "usermodel.clientRoleMapping.clientId": "account",
    "claim.name": "resource_access.account.roles",
    "jsonType.label": "String",
    multivalued: "true",
    "access.token.claim": "true",
    "id.token.claim": "false",
    "userinfo.token.claim": "false",
    "introspection.token.claim": "true",
  });
  return value as unknown as AccountConsoleProfile;
}

/**
 * inspectConsole classifies the native console using its scopes, mappers and
 * direct plus effective account-role mappings. The caller supplies a realm-bound
 * authenticated transport; inherited authority and every assigned scope must fit
 * the same complete configuration before any write is considered. A complete
 * desired state permits verification without mutation, while a partially applied
 * or foreign state is refused for explicit operator reconciliation rather than
 * adopted as a new baseline or automatically repaired.
 */
async function inspectConsole(
  admin: RealmAdmin,
  profile: AccountConsoleProfile,
): Promise<ConsoleState> {
  const consoles = objects(await admin("/clients?clientId=account-console"));
  const accounts = objects(await admin("/clients?clientId=account"));
  assert.equal(consoles.length, 1);
  assert.equal(accounts.length, 1);
  const console = await admin("/clients/" + identifier(consoles[0]!));
  const account = await admin("/clients/" + identifier(accounts[0]!));
  assert.ok(object(console) && object(account));
  assert.equal(console.clientId, "account-console");
  assert.equal(account.clientId, "account");
  for (const key of ["enabled", "publicClient", "standardFlowEnabled"]) {
    assert.equal(console[key], true);
  }
  for (const key of [
    "implicitFlowEnabled",
    "directAccessGrantsEnabled",
    "serviceAccountsEnabled",
    "fullScopeAllowed",
  ]) {
    assert.equal(console[key], false);
  }
  assert.equal(console.protocol, "openid-connect");
  assert.equal(console.rootUrl, "${authBaseUrl}");
  assert.equal(typeof console.baseUrl, "string");
  assert.match(console.baseUrl as string, /^\/realms\/[a-zA-Z0-9_-]+\/account\/$/u);
  assert.deepEqual(console.redirectUris, [console.baseUrl + "*"]);
  assert.deepEqual(console.webOrigins, []);
  assert.ok(object(console.attributes));
  assert.equal(console.attributes["pkce.code.challenge.method"], "S256");
  const realm = await admin("");
  assert.ok(object(realm));
  assert.equal(realm.accessTokenLifespan, 300);
  assert.ok(
    console.attributes["access.token.lifespan"] === undefined ||
      console.attributes["access.token.lifespan"] === "300",
  );
  const base = "/clients/" + identifier(console);
  assert.deepEqual(
    await admin(base + "/roles"),
    [],
    "Console must not own implicit role privileges",
  );
  assert.deepEqual(await admin(base + "/scope-mappings/realm/composite"), []);
  const scopes = objects(await admin("/client-scopes"));
  const basics = scopes.filter((scope) => scope.name === "basic");
  assert.equal(basics.length, 1);
  const basic = basics[0]!;
  assert.equal(basic.protocol, "openid-connect");
  const basicBase = "/client-scopes/" + identifier(basic);
  assert.deepEqual(
    await admin(basicBase + "/scope-mappings"),
    {},
    "Basic must not contribute role mappings",
  );
  const defaults = names(await admin(base + "/default-client-scopes"));
  assert.deepEqual(await admin(base + "/optional-client-scopes"), []);
  const mappings = await admin(base + "/scope-mappings");
  assert.ok(object(mappings) && object(mappings.clientMappings));
  assert.ok(
    mappings.realmMappings === undefined ||
      (Array.isArray(mappings.realmMappings) && mappings.realmMappings.length === 0),
  );
  assert.deepEqual(Object.keys(mappings.clientMappings), ["account"]);
  const rolePath = base + "/scope-mappings/clients/" + identifier(account);
  const directRoles = objects(await admin(rolePath));
  const effective = names(await admin(rolePath + "/composite"));
  const direct = names(directRoles);
  const mappers = objects(await admin(base + "/protocol-mappers/models")).map(mapper);
  const audience = mappers.filter((item) => item.name === "audience resolve");
  assert.equal(audience.length, 1);
  const audienceMapper = audience[0]!;
  assert.ok(object(audienceMapper.config));
  // AudienceResolveProtocolMapper defaults both flags to true for backward compatibility; native import may persist that exact effective configuration explicitly.
  if (Object.keys(audienceMapper.config).length > 0) {
    assert.deepEqual(audienceMapper.config, {
      "access.token.claim": "true",
      "introspection.token.claim": "true",
    });
  }
  assert.deepEqual(audienceMapper, {
    name: "audience resolve",
    protocol: "openid-connect",
    protocolMapper: "oidc-audience-resolve-mapper",
    consentRequired: false,
    config: audienceMapper.config,
  });
  const own = mappers.filter((item) => item.name !== "audience resolve");
  const stock =
    defaults.length === 0 &&
    own.length === 0 &&
    JSON.stringify(direct) === JSON.stringify(["manage-account", "view-groups"]) &&
    JSON.stringify(effective) ===
      JSON.stringify(["manage-account", "manage-account-links", "view-groups"]);
  const desired =
    JSON.stringify(defaults) === JSON.stringify(profile.defaultClientScopes) &&
    own.length === 1 &&
    JSON.stringify(direct) === JSON.stringify(profile.accountRoleScopes) &&
    JSON.stringify(effective) === JSON.stringify(profile.accountRoleScopes);
  assert.ok(
    stock || desired,
    "Incomplete or foreign account-console state requires reconciliation",
  );
  if (desired) {
    assert.deepEqual(own[0], profile.protocolMapper);
  }
  const desiredRoles = await Promise.all(
    profile.accountRoleScopes.map(async (name) => {
      const role = await admin("/clients/" + identifier(account) + "/roles/" + name);
      assert.ok(
        object(role) && role.name === name && role.composite === false && role.clientRole === true,
      );
      return role;
    }),
  );
  const actions = await admin("/authentication/required-actions");
  const link = objects(actions).filter((action) => action.alias === "idp_link");
  assert.equal(link.length, 1);
  assert.equal(link[0]!.enabled, true);
  const linkConfig = link[0]!.config;
  assert.ok(object(linkConfig));
  assert.ok(
    linkConfig.max_auth_age === undefined || linkConfig.max_auth_age === "300",
    "Preserve native 300-second freshness",
  );
  return {
    kind: desired ? "desired" : "stock",
    console,
    account,
    basic,
    actions,
    linkConfig,
    audience: audienceMapper,
    directRoles,
    desiredRoles,
  };
}

/**
 * applyAccountConsoleProfile narrows the existing console without changing users.
 * A realm-bound caller owns operation intent, authentication and reconciliation
 * after a failed or lost response. This function performs no automatic retry.
 *
 * Stock broad account scopes are removed before the two selected roles are
 * granted. Each other mutation uses a dedicated subresource rather than a full
 * client update, so native default-web-origins fallback cannot widen browser
 * access. Final readback must establish a complete desired state and preserve
 * the original resource client, action configuration and other console fields.
 */
export async function applyAccountConsoleProfile(
  admin: RealmAdmin,
): Promise<"created" | "verified"> {
  const profile = await loadAccountConsoleProfile();
  const before = await inspectConsole(admin, profile);
  if (before.kind === "desired") {
    return "verified";
  }
  const base = "/clients/" + identifier(before.console);
  const rolePath = base + "/scope-mappings/clients/" + identifier(before.account);
  // Removing the composite first prevents a successful partial operation from retaining broad account-management token privileges after the narrow mapper appears.
  await admin(rolePath, "DELETE", before.directRoles);
  await admin(rolePath, "POST", before.desiredRoles);
  await admin(base + "/default-client-scopes/" + identifier(before.basic), "PUT");
  await admin(base + "/protocol-mappers/models", "POST", profile.protocolMapper);
  const after = await inspectConsole(admin, profile);
  assert.equal(after.kind, "desired");
  assert.deepEqual(after.account, before.account, "Account resource client unchanged");
  assert.deepEqual(after.audience, before.audience, "Existing audience mapper unchanged");
  assert.deepEqual(after.actions, before.actions, "Native action enablement unchanged");
  assert.deepEqual(after.linkConfig, before.linkConfig, "Native link freshness unchanged");
  const {
    defaultClientScopes: oldScopes,
    protocolMappers: oldMappers,
    ...oldClient
  } = before.console;
  const {
    defaultClientScopes: newScopes,
    protocolMappers: newMappers,
    ...newClient
  } = after.console;
  void oldScopes;
  void oldMappers;
  void newScopes;
  void newMappers;
  assert.deepEqual(newClient, oldClient, "Other console properties unchanged");
  return "created";
}
