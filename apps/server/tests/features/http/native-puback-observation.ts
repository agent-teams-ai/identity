import assert from "node:assert/strict";
import { fromBinary } from "@bufbuild/protobuf";
import {
  AccountLifecycleEventKind,
  AccountLifecycleEventSchema,
} from "@agent-teams/identity-contracts";
import type { Pool } from "pg";
import { readNativeOutbox, type NativeOutboxState } from "./native-puback-database.js";
import { pubAckStream, pubAckSubject, type NativePubAckBroker } from "./native-puback-broker.js";
import type { ObservedPublication } from "./native-puback-relay.js";

/**
 * Requires independently stored broker bytes and the real outstanding SQL claim.
 * The observed PubAck alone is insufficient; neither oracle mutates settlement,
 * claim generation, lease time or the originally admitted human evidence.
 */
export async function verifyNativePublication(
  broker: NativePubAckBroker,
  pool: Pool,
  publication: ObservedPublication,
  original?: NativeOutboxState,
): Promise<NativeOutboxState> {
  const current = await readNativeOutbox(pool);
  assert.equal(publication.eventId, current.eventId);
  assert.equal(publication.stream, pubAckStream);
  assert.equal(publication.sequence, 1, "The owned broker stores exactly the original event");
  assert.equal(publication.duplicate, original !== undefined);
  assert.equal(current.consumerId, "gettok");
  assert.equal(current.kind, "account.attached");
  assert.equal(current.publishedAtMs, null, "Broker acceptance has not settled the SQL claim");
  assert.ok(current.leaseUntilMs !== null && current.leaseUntilMs > current.databaseNowMs);
  assert.ok(
    current.leaseUntilMs - current.databaseNowMs <= 20_000,
    "The production lease is unchanged",
  );
  assert.equal(
    current.claimGeneration,
    original === undefined ? 1n : original.claimGeneration + 1n,
  );
  if (original !== undefined) {
    assert.equal(current.immutable, original.immutable);
    assert.ok(original.leaseUntilMs !== null && current.databaseNowMs >= original.leaseUntilMs);
  }
  const event = fromBinary(AccountLifecycleEventSchema, publication.body);
  assert.equal(event.contractName, "identity.account.lifecycle");
  assert.equal(event.contractVersion, 1);
  assert.equal(event.eventId, current.eventId);
  const account = event.account;
  assert.ok(account !== undefined);
  assert.equal(account.accountId, current.accountId);
  assert.equal(account.authorityIncarnation, "keycloak-test-v1");
  assert.equal(event.consumerId, current.consumerId);
  assert.equal(event.kind, AccountLifecycleEventKind.ATTACHED);
  assert.equal(event.accountRevision, current.revision);
  assert.equal(event.securityEpoch, current.epoch);
  assert.equal(event.attachmentGeneration, current.generation);
  const occurred = event.occurredAt;
  assert.ok(occurred !== undefined && occurred.nanos % 1_000_000 === 0);
  assert.equal(
    Number(occurred.seconds * 1_000n) + occurred.nanos / 1_000_000,
    current.occurredAtMs,
  );
  const stored = await broker.inspector.streams.getMessage(pubAckStream, {
    seq: publication.sequence,
  });
  assert.ok(stored !== null, "The accepted event is independently readable from the file stream");
  assert.equal(stored.seq, publication.sequence);
  assert.equal(stored.subject, pubAckSubject);
  assert.equal(stored.header.get("Nats-Msg-Id"), publication.eventId);
  assert.ok(
    Buffer.from(stored.data).equals(Buffer.from(publication.body)),
    "Stored bytes equal the actual published envelope",
  );
  const state = (await broker.inspector.streams.info(pubAckStream)).state;
  assert.equal(state.messages, 1);
  assert.equal(state.first_seq, publication.sequence);
  assert.equal(state.last_seq, publication.sequence);
  broker.assertRunning();
  return current;
}
