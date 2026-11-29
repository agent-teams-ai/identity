# Ordinary lifecycle delivery

This P4 candidate connects the existing account outbox to an explicitly
configured recipient through NATS JetStream. Source review and native
materialization precede any claim that this new chain passed its joined E2E.
The separate terminal closure API keeps its captured-participant semantics;
ordinary lifecycle delivery does not report erasure or settle terminal work.

## Static ownership

The Identity Host owns one dispatch worker and a separate authenticated
publisher connection for each configured recipient. The existing account application owns the durable
outbox claim and exact acknowledgement. Publication returns only after the
official JetStream client receives a matching durable PubAck; a missing reply
retains the existing event identity for retry after its claim expires.
Readiness remains failed through empty polls after an uncertain publication
and clears only after an actual acknowledged delivery.

The product owns its existing lifecycle hook, one bounded pull operation at a
time, a dedicated status-workload connection/cache, and PostgreSQL. Authentication,
recipient, authority incarnation and version validation precede any inbox write.
The first transaction records both the immutable envelope and monotonic counter
floor, including before a local user has a central binding. The status RPC runs
outside that transaction. A second transaction checks the latest floor, applies
validated current status and completes the inbox atomically. Only then does the
transport issue a confirmed broker ACK.

An exact applied duplicate issues ACK without reading fresh status. Conflicting
reuse of an event ID remains observable and cannot overwrite the original
payload or completion time. A failed status read, stale observation or failed
completion transaction leaves the receipt pending. An uncertain broker ACK
preserves the already committed applied receipt; exact redelivery then needs
only ACK, without another status observation. Concurrent publication
and first login obey the same account-lock ordering; a stale callback cannot
create a user beneath an already committed floor. Existing session proof,
epoch, attachment generation and absolute deadline remain issuance facts.

## Configuration and transport scope

`IDENTITY_LIFECYCLE_RECIPIENTS_JSON` is an explicit bounded list containing
`consumerId`, `serverUrl`, `user`, `password` and `stream`. The Host admits only
recipients already configured for ordinary status reads. Every recipient uses
`identity.lifecycle.v1.<consumerId>`, separate broker credentials and a
preprovisioned persistent stream. Normal deployment requires verified TLS.
Plain NATS is admitted only by the existing explicit TEST loopback profile.

GetTok uses its existing central-mode configuration:
`lifecycle_broker_url`, `lifecycle_broker_user`, `lifecycle_broker_password`,
`lifecycle_stream` and `lifecycle_durable`. Partial configuration refuses startup.
The same admitted ordinary status client supplies `identity.status:read` through
an independently owned pool/cache and the delivery context. These values do not
change browser refresh, terminal credentials or public authentication policy.

Preprovision one exact-subject file stream and an explicit-ACK durable pull
consumer. The adapter requires finite message, byte, delivery, request and
outstanding-ACK limits. Runtime credentials cannot create or modify resources.
The disposable fixture uses capacity refusal (`DiscardNew`), no automatic
age deletion, one replica and no consumer inactivity expiry. These TEST values
do not select production retention, high availability, a deletion horizon or an
exactly-once guarantee.

## Repair and owned reconstruction

The consumer records fixed reconciliation failure categories in pending inbox
rows and emits a fixed lifecycle diagnostic. A broker permission failure or
disconnect makes that exact adapter unavailable. Automatic reconnection is
disabled: reconstruct its existing lifecycle owner with the same durable
consumer and database after repairing infrastructure. An idle pull does not
clear a preceding delivery-failure diagnostic.

Inspect retained inbox state and the configured durable's pending, redelivery
and ACK-floor information together. A conflict, malformed delivery, exhausted
MaxDeliver or full stream requires operator reconciliation under the existing
owner; none authorizes ACK, purge, deletion, a fabricated status, skipping the
event, or advancing a checkpoint. Restoring broker capacity and a valid
consumer does not recreate a lost account incarnation or a forgotten local
floor. Production retention/recovery choices remain D2/D4 decisions.

## Native evidence to collect

The joined native lane uses the real official broker, producer outbox,
generated wire contract, separate workload status RPC, product application,
migrated PostgreSQL and original browser/session flow. Its named lifecycle
witness must demonstrate an applied delivery, loss at the broker ACK boundary,
reconstruction with the same durable/inbox, ACK-only replay without another
status request, and an empty pull distinct from owner cancellation or transport
failure. Real broker account separation and exact recipient permissions are
checked before the application starts. Original D8 and terminal scenarios
remain mandatory and retain their own immutable proof deadlines.

The PostgreSQL suite separately observes pre-binding floors, a real paused
authority read raced by a newer event, conflicting duplicates, rollback after
projection work, and both lock-order outcomes of first login against delivery.
Those deterministic barriers are database/application evidence; they do not
claim another HTTP process or provider channel. Native materialization, actual
protocol parity, functional tests and joined runtime execution remain separate
receipts tied to their exact source pair.

### Producer PubAck loss

The separate `outbox-publication.native.ts` case runs in the ordinary native
authentication lane. It uses the same verified broker binary and real provider,
but owns a fresh stream/account and a randomly named schema inside the guarded
`identity_test` database. The existing migration is applied unchanged. The
GetTok and D8 case budgets remain unchanged.

One public Host admits a real human and publishes the resulting outbox event.
A bounded TCP relay reads the matching real PubAck, independently verifies the
stored broker bytes and still-unsettled SQL claim, and only then closes both
sockets before forwarding any reply. That positive observation must precede
the unchanged publisher timeout. The first Host must expose failed readiness
and leave the event, claim generation and original lease unchanged.

After that Host and relay have closed, a new public Host initially observes the
same live lease. Only the real database clock can make the event eligible again.
The second publication must retain the event ID and body, receive a real
`duplicate=true` PubAck with the original stream sequence, and then settle SQL.
The independent stream readback must still contain exactly one message. The
entire original admission receipt is compared unchanged, and both original
returned deadlines must still be live. No SQL clock, lease or receipt is edited
by the fixture.

The closed-shape `nativeIdentityPublication` witness is emitted only after both
Hosts, the relay sockets, broker connections/process and the exclusively owned
schema have been released. This is in-process Host reconstruction, not a
multi-process deployment or automatic broker recovery claim. Source, strict
compilation and native execution remain separate qualification receipts; the
new scenario has no successful runtime receipt until it actually executes.

## Pinned upstream inputs

- NATS server `2.15.3`, source
  [2a9066eb57ff4aa50d8e6a979bdfbd6a8b9db251](https://github.com/nats-io/nats-server/tree/2a9066eb57ff4aa50d8e6a979bdfbd6a8b9db251).
  The Linux amd64 archive is exactly 7,379,211 bytes with SHA-256
  `32e18c1e78d7ef4f86e483070eef3abb2647c3d4d67e29668077c7ad81da0797`.
- Official Node transport and JetStream packages `3.5.0`, source
  [9ee1cd4b73bb5f2996564c2250dae42958de36d3](https://github.com/nats-io/nats.js/tree/9ee1cd4b73bb5f2996564c2250dae42958de36d3).
  The public publish promise returns PubAck; its stream/sequence are checked
  before outbox settlement. Client close and Host joining remain separate owners.
- Official Go client `1.56.0`, source
  [d18c9e7a4d9fb75371669402abaf0c1ca38e0f5a](https://github.com/nats-io/nats.go/tree/d18c9e7a4d9fb75371669402abaf0c1ca38e0f5a).
  Bounded Fetch closes its response channel; normal server no-message/expiry
  responses differ from a missing reply or caller cancellation. `DoubleAck`
  waits for a broker acknowledgement reply after durable application completion.

### Node declaration correction

The published `@nats-io/nats-core@3.5.0` declarations describe `Msg.headers` and
`NatsConnection.info` as optional values, while their public implementation
getters explicitly return `undefined`. TypeScript 7.0.2 with the repository's
exact optional property checking rejects that mismatch. The pinned
[pnpm patch](../../architecture/dependencies/nats-core-3.5.0.patch) adds the
explicit `undefined` alternative to those two public interface members in the
CommonJS and ESM declarations. It changes four declaration lines and no runtime
JavaScript, exports, package version or protocol behavior. Strict compiler
options and library checking remain enabled.

The original npm tarball has SHA-256
`e3766a2658cfa436276b9a696589113e6ab16eb627c044195f71a2d10bde78a8`;
its lockfile retains the registry SHA-512 integrity. Each original `core.d.ts`
has SHA-256 `3629bb16f426faa1802301a074651e0236225a33a138870829691a4521239426`;
each corrected declaration has
`32ac82cbacb389b94c772721a474e8cc15f3f0cbcdb77b70700b97a42719220f`.
The patch is a reviewed native input and a build input, applied by pnpm during
the frozen installation. Remove it only after a published replacement passes
the same strict compilation and real NATS qualification. This record describes
the correction; successful compilation and runtime remain separate receipts.
