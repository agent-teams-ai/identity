import { implement } from "@get-modular/assembly";
import { scoped } from "@get-modular/resources";
import type { Pool } from "pg";
import { createAccounts } from "../adapters/inbound/direct-api.js";
import { createAccountClosures } from "../adapters/inbound/direct-closure-api.js";
import {
  createAccountEventDelivery,
  type RecipientDelivery,
} from "../adapters/inbound/direct-event-delivery.js";
import { createKeycloakAuthentication } from "../adapters/inbound/keycloak-authentication.js";
import type { KeycloakAuthenticationConfig } from "../adapters/inbound/keycloak-authentication.js";
import { createPostgresAccountStore } from "../adapters/outbound/postgres-store.js";
import { createPostgresClosureStore } from "../adapters/outbound/postgres-closures.js";
import { createPostgresOutboxDelivery } from "../adapters/outbound/postgres-outbox.js";
import {
  createJetStreamEventPublisher,
  validateJetStreamRecipient,
  type JetStreamRecipient,
} from "../adapters/outbound/jetstream-events.js";
import type { AdmissionPolicy } from "../domain/admission-policy.js";
import {
  AccountApiContract,
  AccountAuthenticationContract,
  AccountClosureContract,
  AccountEventDeliveryContract,
} from "./account.contracts.js";
import type { AccountCapabilities } from "./account.contracts.js";
import { accountDeclaration } from "./account.declaration.js";

export interface AccountGroupOptions {
  readonly pool: Pool;
  readonly authentication: KeycloakAuthenticationConfig;
  readonly policy: AdmissionPolicy;
  readonly newId: () => string;
  readonly delivery?: readonly JetStreamRecipient[];
}
export function createAccountEntry(options: AccountGroupOptions) {
  const configuration = options.delivery ?? [];
  if (
    configuration.length > 16 ||
    new Set(configuration.map((item) => item.consumerId)).size !== configuration.length
  ) {
    throw new TypeError("Invalid lifecycle delivery recipients");
  }
  for (const recipient of configuration) {
    validateJetStreamRecipient(recipient);
    if (
      !options.authentication.clients.some(
        (client) => client.consumerId === recipient.consumerId && client.kind === "workload",
      )
    ) {
      throw new TypeError("Lifecycle recipient has no admitted status workload");
    }
  }
  if (options.delivery === undefined || options.delivery.length === 0) {
    return implement<AccountCapabilities>()(accountDeclaration, async () =>
      accountParts(options, []),
    );
  }
  return implement<AccountCapabilities>()(
    accountDeclaration,
    scoped("identity/account-events", async (_dependencies, context) => {
      const recipients: RecipientDelivery[] = [];
      for (const recipient of options.delivery ?? []) {
        const publisher = await context.resources.setup({
          name: `jetstream-${recipient.consumerId}`,
          setup: async () => createJetStreamEventPublisher(recipient),
          cleanup: async (value) => value.close(),
        });
        recipients.push({
          consumerId: recipient.consumerId,
          outbox: createPostgresOutboxDelivery(options.pool, recipient.consumerId),
          publish: publisher.publish,
          ready: publisher.ready,
        });
      }
      return accountParts(options, recipients);
    }),
  );
}

function accountParts(options: AccountGroupOptions, recipients: readonly RecipientDelivery[]) {
  const store = createPostgresAccountStore(options.pool);
  const accounts = createAccounts({ store, newId: options.newId, policy: options.policy });
  const authentication = createKeycloakAuthentication(options.authentication);
  const closures = createAccountClosures({
    store: createPostgresClosureStore(options.pool),
    maximumClockSkewMs: options.policy.maximumClockSkewMs,
  });
  const events = createAccountEventDelivery(recipients);
  return {
    instance: { api: accounts.api, authentication, closures, events },
    capabilities: {
      [AccountApiContract.id]: accounts.api,
      [AccountAuthenticationContract.id]: authentication,
      [AccountClosureContract.id]: closures,
      [AccountEventDeliveryContract.id]: events,
    },
  };
}
