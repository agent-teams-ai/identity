import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

type Provider = "github" | "gitlab" | "google";
interface Credentials {
  readonly clientId: string;
  readonly clientSecret: string;
}
export interface BrokerProvisioning {
  readonly adminBaseUrl: string;
  readonly realm: string;
  readonly adminToken: string;
  readonly firstBrokerLoginFlow: string;
  readonly credentials: Readonly<Partial<Record<Provider, Credentials>>>;
  readonly allowTestLoopback?: boolean;
}
interface ProviderRepresentation {
  readonly alias: Provider;
  readonly providerId: Provider;
  readonly enabled: boolean;
  readonly trustEmail: boolean;
  readonly storeToken: boolean;
  readonly firstBrokerLoginFlowAlias: string;
  readonly config: Credentials & Readonly<Record<string, string>>;
}

const brokers = ["github", "gitlab", "google"] as const;
export const BROKER_LOGIN_FLOW = "identity-first-broker-no-link";

const providerSettings = {
  github: { defaultScope: "user:email", githubJsonFormat: "true" },
  gitlab: { defaultScope: "read_user openid" },
  google: {
    defaultScope: "openid email profile",
    issuer: "https://accounts.google.com",
    validateSignature: "true",
    useJwksUrl: "true",
    jwksUrl: "https://www.googleapis.com/oauth2/v3/certs",
    offlineAccess: "false",
  },
} as const;

/** Non-secret settings shared with owned TEST realm imports. */
export const brokerProviderSettings = (provider: Provider): Readonly<Record<string, string>> => ({
  ...providerSettings[provider],
});

/** One supported flow shared by realm imports and create-only provisioning. */
export function brokerLoginFlow(alias: string = BROKER_LOGIN_FLOW) {
  if (!/^[a-zA-Z0-9_.-]{1,100}$/u.test(alias)) {
    throw new Error("Invalid first-broker flow alias");
  }
  return {
    alias,
    description: "Create a unique broker user; never link a matching email or username",
    providerId: "basic-flow",
    topLevel: true,
    builtIn: false,
    authenticationExecutions: [
      {
        authenticator: "idp-review-profile",
        requirement: "REQUIRED",
        priority: 10,
        authenticatorFlow: false,
        userSetupAllowed: false,
      },
      {
        authenticator: "idp-create-user-if-unique",
        requirement: "REQUIRED",
        priority: 20,
        authenticatorFlow: false,
        userSetupAllowed: false,
      },
    ],
  };
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonempty = (value: string, max: number): boolean => {
  if (value.length === 0 || value.length > max || value.trim() !== value) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127) {
      return false;
    }
  }
  return true;
};

function endpoint(input: BrokerProvisioning): string {
  let url: URL;
  try {
    url = new URL(input.adminBaseUrl);
  } catch {
    throw new Error("Invalid trusted Keycloak administrator endpoint");
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (
    (url.protocol !== "https:" &&
      !(input.allowTestLoopback === true && url.protocol === "http:" && loopback)) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    input.adminBaseUrl !== url.origin + (url.pathname === "/" ? "" : url.pathname) ||
    /%|\/\//u.test(url.pathname) ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(input.realm)
  ) {
    throw new Error("Invalid trusted Keycloak administrator endpoint");
  }
  return url.origin + (url.pathname === "/" ? "" : url.pathname) + "/admin/realms/" + input.realm;
}

function validate(input: BrokerProvisioning) {
  const root = endpoint(input);
  if (
    !nonempty(input.adminToken, 8192) ||
    !/^[a-zA-Z0-9_.-]{1,100}$/u.test(input.firstBrokerLoginFlow) ||
    input.firstBrokerLoginFlow === "first broker login"
  ) {
    throw new Error("Explicit reviewed broker flow and admin credentials are required");
  }
  const supplied = Object.keys(input.credentials);
  if (
    supplied.length === 0 ||
    supplied.some((name) => !brokers.some((provider) => provider === name))
  ) {
    throw new Error("Explicit supported broker selection is required");
  }
  const selected = brokers
    .filter((alias) => supplied.includes(alias))
    .map((alias) => {
      const credentials = input.credentials[alias];
      if (
        credentials === undefined ||
        !nonempty(credentials.clientId, 512) ||
        !nonempty(credentials.clientSecret, 2048)
      ) {
        throw new Error("Missing bounded " + alias + " OAuth application credentials");
      }
      return { alias, credentials };
    });
  return { root, selected };
}

async function readJson(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > 65_536 || response.body === null) {
    throw new Error("Invalid Keycloak administrator response");
  }
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      bytes += result.value.byteLength;
      if (bytes > 65_536) {
        throw new Error("Keycloak administrator response is too large");
      }
      pieces.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => null);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(pieces)));
  } catch {
    throw new Error("Invalid Keycloak administrator response");
  }
}

type AdminCall = (path: string, method: "GET" | "POST", body?: string) => Promise<unknown>;

async function ensureBrokerFlow(root: string, alias: string, call: AdminCall): Promise<void> {
  const expectedFlow = brokerLoginFlow(alias);
  const flowsRoute = root + "/authentication/flows";
  const findFlow = async () => {
    const flows = await call(flowsRoute, "GET");
    if (!Array.isArray(flows)) {
      throw new Error("Invalid Keycloak authentication flow inventory");
    }
    return flows.find(
      (item: unknown) => record(item) && item.alias === expectedFlow.alias,
    ) as unknown;
  };
  let flow = await findFlow();
  if (flow === undefined) {
    const { authenticationExecutions, ...representation } = expectedFlow;
    await call(flowsRoute, "POST", JSON.stringify(representation));
    flow = await findFlow();
    if (!record(flow) || typeof flow.id !== "string" || !nonempty(flow.id, 128)) {
      throw new Error("Created broker flow requires manual reconciliation");
    }
    for (const execution of authenticationExecutions) {
      await call(
        root + "/authentication/executions",
        "POST",
        JSON.stringify({
          parentFlow: flow.id,
          authenticator: execution.authenticator,
          requirement: execution.requirement,
          priority: execution.priority,
          authenticatorFlow: execution.authenticatorFlow,
        }),
      );
    }
  }
  const executions = await call(flowsRoute + "/" + expectedFlow.alias + "/executions", "GET");
  if (
    !record(flow) ||
    flow.providerId !== "basic-flow" ||
    flow.topLevel !== true ||
    flow.builtIn !== false ||
    !Array.isArray(executions) ||
    executions.length !== expectedFlow.authenticationExecutions.length ||
    !expectedFlow.authenticationExecutions.every((expected, index) => {
      const observed: unknown = executions[index];
      return (
        record(observed) &&
        observed.providerId === expected.authenticator &&
        observed.requirement === "REQUIRED" &&
        observed.level === 0 &&
        observed.index === index &&
        observed.authenticationFlow !== true &&
        (observed.authenticationConfig === undefined || observed.authenticationConfig === null)
      );
    })
  ) {
    throw new Error("Existing first-broker flow is not the supported no-link flow");
  }
}

/**
 * Install the fixed no-link first-login flow if absent and create disabled
 * selected brokers. Existing flows are verified, never repaired in place.
 * Activation still requires separate real-provider login qualification.
 */
export async function provisionKeycloakBrokers(
  input: BrokerProvisioning,
  request: typeof fetch = fetch,
): Promise<readonly Provider[]> {
  const { root, selected } = validate(input);
  const route = root + "/identity-provider/instances";
  const call: AdminCall = async (path, method, body) => {
    let status: number | undefined;
    try {
      const result = await request(path, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(7_000),
        headers: {
          accept: "application/json",
          authorization: "Bearer " + input.adminToken,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
      });
      status = result.status;
      if (method === "GET" && result.status === 200) {
        return readJson(result);
      }
      if (method === "POST" && result.status === 201) {
        await result.body?.cancel();
        return;
      }
    } catch {
      // Upstream errors may contain secrets or serialized request bodies.
    }
    throw new Error(
      "Keycloak broker " +
        method +
        " " +
        path.slice(root.length) +
        " failed: " +
        (status ?? "transport"),
    );
  };
  const realm = await call(root, "GET");
  if (!record(realm) || realm.duplicateEmailsAllowed !== false) {
    throw new Error("Broker realm must reject duplicate email addresses");
  }
  const existing = await call(route, "GET");
  if (
    !Array.isArray(existing) ||
    existing.length > 32 ||
    existing.some(
      (item: unknown) =>
        typeof item !== "object" ||
        item === null ||
        !("alias" in item) ||
        typeof item.alias !== "string",
    ) ||
    existing.some((item: { alias?: string }) => selected.some(({ alias }) => item.alias === alias))
  ) {
    throw new Error("Existing broker aliases require manual reconciliation");
  }
  await ensureBrokerFlow(root, input.firstBrokerLoginFlow, call);
  const created: Provider[] = [];
  for (const { alias, credentials } of selected) {
    const representation: ProviderRepresentation = {
      alias,
      providerId: alias,
      enabled: false,
      trustEmail: false,
      storeToken: false,
      firstBrokerLoginFlowAlias: input.firstBrokerLoginFlow,
      config: {
        ...credentials,
        ...brokerProviderSettings(alias),
      },
    };
    try {
      await call(route, "POST", JSON.stringify(representation));
      created.push(alias);
    } catch {
      throw new Error(
        "Broker provisioning stopped; created disabled: " + (created.join(",") || "none"),
      );
    }
  }
  const observed = await call(route, "GET");
  if (
    !Array.isArray(observed) ||
    !selected.every(({ alias }) =>
      observed.some((item: unknown) =>
        storedBrokerMatches(item, alias, input.firstBrokerLoginFlow),
      ),
    )
  ) {
    throw new Error("Broker setup requires operator review of actual stored state");
  }
  return created;
}

function storedBrokerMatches(item: unknown, alias: Provider, flow: string): boolean {
  if (!record(item) || !record(item.config)) {
    return false;
  }
  const config = item.config;
  return (
    item.alias === alias &&
    item.providerId === alias &&
    item.enabled === false &&
    item.trustEmail === false &&
    item.storeToken === false &&
    item.firstBrokerLoginFlowAlias === flow &&
    Object.entries(brokerProviderSettings(alias)).every(([key, value]) => config[key] === value)
  );
}

function environmentCredentials(env: NodeJS.ProcessEnv): BrokerProvisioning["credentials"] {
  const selected = (env.KEYCLOAK_BROKERS ?? "github,gitlab").split(",");
  if (
    new Set(selected).size !== selected.length ||
    selected.some((alias) => !brokers.some((provider) => provider === alias))
  ) {
    throw new Error("Explicit supported broker selection is required");
  }
  return Object.fromEntries(
    selected.map((alias) => [
      alias,
      {
        clientId: env[alias.toUpperCase() + "_OAUTH_CLIENT_ID"] ?? "",
        clientSecret: env[alias.toUpperCase() + "_OAUTH_CLIENT_SECRET"] ?? "",
      },
    ]),
  );
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    const env = process.env;
    const created = await provisionKeycloakBrokers({
      adminBaseUrl: env.KEYCLOAK_ADMIN_BASE_URL ?? "",
      realm: env.KEYCLOAK_REALM ?? "",
      adminToken: env.KEYCLOAK_ADMIN_ACCESS_TOKEN ?? "",
      firstBrokerLoginFlow: env.KEYCLOAK_FIRST_BROKER_FLOW ?? "",
      credentials: environmentCredentials(env),
    });
    process.stdout.write("Created disabled Keycloak brokers: " + created.join(",") + "\n");
  } catch {
    process.stderr.write(
      "Keycloak broker provisioning refused; inspect provider state securely.\n",
    );
    process.exitCode = 1;
  }
}
