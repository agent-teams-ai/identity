import { create, toBinary } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  AccountLifecycleEventKind,
  AccountLifecycleEventSchema,
} from "@agent-teams/identity-contracts";
import { connect } from "@nats-io/transport-node";
import { jetstream } from "@nats-io/jetstream";
import type { ClaimedAccountEvent } from "../../application/ports/account-outbox.js";

export interface JetStreamRecipient {
  readonly consumerId: string;
  readonly serverUrl: string;
  readonly user: string;
  readonly password: string;
  readonly stream: string;
  readonly testMode: boolean;
}

export interface AccountEventPublisher {
  readonly publish: (event: ClaimedAccountEvent) => Promise<void>;
  readonly ready: () => boolean;
  readonly close: () => Promise<void>;
}

function validateBrokerEndpoint(serverUrl: string, testMode: boolean): void {
  const endpoint = new URL(serverUrl);
  const loopback = endpoint.hostname === "127.0.0.1" || endpoint.hostname === "[::1]";
  if (
    serverUrl.length > 512 ||
    endpoint.hostname === "" ||
    (testMode && !loopback) ||
    endpoint.username !== "" ||
    endpoint.password !== "" ||
    endpoint.search !== "" ||
    endpoint.hash !== "" ||
    (endpoint.pathname !== "" && endpoint.pathname !== "/") ||
    (endpoint.protocol !== "tls:" && !(testMode && loopback && endpoint.protocol === "nats:"))
  ) {
    throw new TypeError("Invalid lifecycle broker configuration");
  }
}

/** Endpoint and credentials belong to trusted composition, never an event body. */
export function validateJetStreamRecipient(configuration: JetStreamRecipient): void {
  validateBrokerEndpoint(configuration.serverUrl, configuration.testMode);
  if (
    !/^[a-z0-9][a-z0-9._-]{0,127}$/u.test(configuration.consumerId) ||
    !/^[A-Z][A-Z0-9_]{0,63}$/u.test(configuration.stream) ||
    !/^[A-Za-z0-9._-]{1,128}$/u.test(configuration.user) ||
    configuration.password.length === 0 ||
    configuration.password.length > 1_024 ||
    /[\r\n\0]/u.test(configuration.password)
  ) {
    throw new TypeError("Invalid lifecycle broker configuration");
  }
}

/**
 * Owns one publisher connection for one configured recipient. A publish completes
 * only after a matching durable PubAck. Timeout or connection failure remains
 * uncertain; the account lease and exact event ID govern the next attempt.
 * The Host joins its worker before closing this connection.
 */
export async function createJetStreamEventPublisher(
  configuration: JetStreamRecipient,
): Promise<AccountEventPublisher> {
  validateJetStreamRecipient(configuration);
  const endpoint = new URL(configuration.serverUrl);
  const connection = await connect({
    servers: configuration.serverUrl,
    user: configuration.user,
    pass: configuration.password,
    inboxPrefix: `_INBOX.identity.publisher.${configuration.consumerId}`,
    timeout: 3_000,
    reconnect: false,
    ignoreClusterUpdates: true,
    pingInterval: 5_000,
    maxPingOut: 2,
    tls: endpoint.protocol === "tls:" ? {} : null,
  });
  const broker = jetstream(connection);
  return {
    ready: () => !connection.isClosed() && !connection.isDraining(),
    close: async () => connection.close(),
    publish: async (event) => {
      if (event.consumerId !== configuration.consumerId) {
        throw new TypeError("Lifecycle event recipient mismatch");
      }
      const payload = encodeAccountEvent(event);
      const receipt = await broker.publish(
        `identity.lifecycle.v1.${configuration.consumerId}`,
        payload,
        {
          msgID: event.eventId,
          timeout: 4_000,
          retries: 1,
          expect: { streamName: configuration.stream },
        },
      );
      if (
        receipt.stream !== configuration.stream ||
        !Number.isSafeInteger(receipt.seq) ||
        receipt.seq <= 0
      ) {
        throw new Error("Lifecycle publication acknowledgement is invalid");
      }
    },
  };
}

/** Only immutable transition facts cross the wire; claim settlement remains private. */
function encodeAccountEvent(event: ClaimedAccountEvent): Uint8Array {
  const maximumCounter = 9_223_372_036_854_775_807n;
  if (
    !Number.isSafeInteger(event.observedAtMs) ||
    event.observedAtMs <= 0 ||
    event.observedAtMs > 253_402_300_799_999 ||
    !["account.attached", "account.eligibility-changed"].includes(event.kind) ||
    event.accountRevision <= 0n ||
    event.accountRevision > maximumCounter ||
    event.securityEpoch <= 0n ||
    event.securityEpoch > maximumCounter ||
    event.attachmentGeneration <= 0n ||
    event.attachmentGeneration > maximumCounter
  ) {
    throw new TypeError("Invalid persisted lifecycle event");
  }
  const kind =
    event.kind === "account.attached"
      ? AccountLifecycleEventKind.ATTACHED
      : AccountLifecycleEventKind.ELIGIBILITY_CHANGED;
  const value = create(AccountLifecycleEventSchema, {
    contractName: "identity.account.lifecycle",
    contractVersion: 1,
    eventId: event.eventId,
    account: { accountId: event.accountId, authorityIncarnation: event.authorityIncarnation },
    consumerId: event.consumerId,
    kind,
    accountRevision: event.accountRevision,
    securityEpoch: event.securityEpoch,
    attachmentGeneration: event.attachmentGeneration,
    occurredAt: timestampFromMs(event.observedAtMs),
  });
  const payload = toBinary(AccountLifecycleEventSchema, value);
  if (payload.byteLength > 4_096) {
    throw new TypeError("Lifecycle event exceeds its wire bound");
  }
  return payload;
}
