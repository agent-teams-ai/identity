import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import { IdentityService } from "@agent-teams/identity-contracts";
import { startServer } from "../../../src/composition/server.root.js";
import { createNativePubAckBroker, pubAckStream, pubAckSubject } from "./native-puback-broker.js";
import {
  createNativeOutboxDatabase,
  readNativeOutbox,
  readNativeResolutionReceipt,
  type NativeOutboxState,
} from "./native-puback-database.js";
import { createNativePubAckRelay, type ObservedPublication } from "./native-puback-relay.js";
import { verifyNativePublication } from "./native-puback-observation.js";

const execute = promisify(execFile);

async function humanCredential(signal: AbortSignal): Promise<string> {
  try {
    const result = await execute(
      process.execPath,
      [
        resolve(
          process.cwd(),
          ".test-build/packages/identity/tests/features/account/keycloak-credentials.native.js",
        ),
        "gettok",
      ],
      { env: process.env, encoding: "utf8", timeout: 30_000, maxBuffer: 65_536, signal },
    );
    const credentials: unknown = JSON.parse(result.stdout);
    assert.ok(
      typeof credentials === "object" &&
        credentials !== null &&
        "accessToken" in credentials &&
        typeof credentials.accessToken === "string" &&
        credentials.accessToken.length > 0 &&
        credentials.accessToken.length <= 16_384,
    );
    return credentials.accessToken;
  } catch {
    throw new Error("Native PubAck credential fixture failed");
  }
}

function milliseconds(
  timestamp: { readonly seconds: bigint; readonly nanos: number } | undefined,
): number {
  assert.ok(
    timestamp !== undefined &&
      timestamp.nanos >= 0 &&
      timestamp.nanos < 1_000_000_000 &&
      timestamp.nanos % 1_000_000 === 0,
  );
  const value = Number(timestamp.seconds * 1_000n) + timestamp.nanos / 1_000_000;
  assert.ok(Number.isSafeInteger(value) && value > 0);
  return value;
}

async function awaitReadiness(
  address: string,
  expected: number,
  signal: AbortSignal,
): Promise<void> {
  const deadline = performance.now() + 5_000;
  for (;;) {
    signal.throwIfAborted();
    const response = await fetch(address + "/health/ready", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
      redirect: "error",
    });
    const status = response.status;
    await response.body?.cancel();
    if (status === expected) {
      return;
    }
    assert.ok(
      performance.now() < deadline,
      "The public Host did not expose the expected readiness",
    );
    await delay(50, undefined, { signal });
  }
}

async function exercise(
  signal: AbortSignal,
  own: (close: () => Promise<void>) => void,
): Promise<void> {
  const database = await createNativeOutboxDatabase();
  own(database.close);
  const broker = await createNativePubAckBroker(signal);
  own(broker.close);
  let initial: NativeOutboxState | undefined;
  let firstRequestStarted: number | undefined;
  const uncertain = await createNativePubAckRelay({
    target: broker.recipient.serverUrl,
    subject: pubAckSubject,
    expectedStream: pubAckStream,
    drop: true,
    signal,
    verify: async (value) => {
      initial = await verifyNativePublication(broker, database.pool, value);
      assert.ok(
        firstRequestStarted !== undefined && performance.now() - firstRequestStarted < 4_000,
        "The real loss must occur before even the enclosing admission reaches the publisher timeout",
      );
    },
  });
  own(uncertain.close);
  const issuer = process.env.IDENTITY_TEST_ISSUER;
  assert.ok(issuer !== undefined);
  const configuredIssuer = new URL(issuer);
  assert.ok(
    configuredIssuer.protocol === "http:" &&
      configuredIssuer.hostname === "127.0.0.1" &&
      configuredIssuer.pathname === "/realms/identity-test" &&
      configuredIssuer.search === "" &&
      configuredIssuer.hash === "",
    "Only the actual disposable provider is admitted",
  );
  const configuration: Parameters<typeof startServer>[0] = {
    databaseUrl: database.databaseUrl,
    host: "127.0.0.1",
    port: 0,
    authentication: {
      issuer,
      authorityId: "keycloak-test-puback",
      authorityIncarnation: "keycloak-test-v1",
      clients: [
        {
          kind: "human",
          clientId: "gettok-test-bff",
          consumerId: "gettok",
          providerControlPolicyId: "gettok-ordinary-login",
          policyVersion: "1",
        },
        { kind: "workload", clientId: "gettok-test-workload", consumerId: "gettok" },
      ],
    },
    delivery: [{ ...broker.recipient, serverUrl: uncertain.address }],
  };
  const first = await startServer(configuration);
  let firstClosing: Promise<void> | undefined;
  const closeFirst = (): Promise<void> =>
    (firstClosing ??= (async () => {
      assert.ok((await first.close()).complete, "First public Host must release its resources");
    })());
  own(closeFirst);
  await awaitReadiness(first.address, 200, signal);
  const token = await humanCredential(signal);
  const client = createClient(
    IdentityService,
    createConnectTransport({ baseUrl: first.address, httpVersion: "1.1" }),
  );
  firstRequestStarted = performance.now();
  const issued = await client.resolveSelf(
    { idempotencyKey: "native-puback-loss-original-admission" },
    {
      headers: { authorization: "Bearer " + token },
      timeoutMs: 5_000,
      signal,
    },
  );
  assert.ok(issued.status?.account !== undefined && issued.admission !== undefined);
  const originalStatusDeadline = milliseconds(issued.status.validUntil);
  const originalProofDeadline = milliseconds(issued.admission.validUntil);
  const receipt = await readNativeResolutionReceipt(database.pool);
  const lost = await uncertain.observed;
  assert.ok(
    lost.status === "observed",
    "Real PubAck and independent persistence must precede intentional loss",
  );
  assert.ok(initial !== undefined && initial.leaseUntilMs !== null);
  const original = initial;
  assert.ok(original.leaseUntilMs !== null);
  assert.equal(original.accountId, issued.status.account.accountId);
  await awaitReadiness(first.address, 503, signal);
  await closeFirst();
  await uncertain.close();
  const before = await readNativeOutbox(database.pool);
  assert.equal(before.immutable, original.immutable);
  assert.equal(before.claimGeneration, original.claimGeneration);
  assert.equal(before.leaseUntilMs, original.leaseUntilMs);
  assert.equal(
    before.publishedAtMs,
    null,
    "A committed broker message without its PubAck cannot settle the outbox",
  );
  assert.ok(
    before.databaseNowMs < original.leaseUntilMs,
    "Reconstruction begins while the original SQL lease is still live",
  );

  await reconstruct(
    {
      database,
      broker,
      configuration,
      original,
      leaseUntilMs: original.leaseUntilMs,
      lost: lost.publication,
      receipt,
      originalStatusDeadline,
      originalProofDeadline,
    },
    signal,
    own,
  );
}

interface OriginalPublication {
  readonly database: Awaited<ReturnType<typeof createNativeOutboxDatabase>>;
  readonly broker: Awaited<ReturnType<typeof createNativePubAckBroker>>;
  readonly configuration: Parameters<typeof startServer>[0];
  readonly original: NativeOutboxState;
  readonly leaseUntilMs: number;
  readonly lost: ObservedPublication;
  readonly receipt: string;
  readonly originalStatusDeadline: number;
  readonly originalProofDeadline: number;
}

async function reconstruct(
  context: OriginalPublication,
  signal: AbortSignal,
  own: (close: () => Promise<void>) => void,
): Promise<void> {
  const {
    database,
    broker,
    configuration,
    original,
    leaseUntilMs,
    lost,
    receipt,
    originalStatusDeadline,
    originalProofDeadline,
  } = context;
  const retry = await createNativePubAckRelay({
    target: broker.recipient.serverUrl,
    subject: pubAckSubject,
    expectedStream: pubAckStream,
    drop: false,
    signal,
    verify: async (value) => {
      await verifyNativePublication(broker, database.pool, value, original);
    },
  });
  own(retry.close);
  const second = await startServer({
    ...configuration,
    delivery: [{ ...broker.recipient, serverUrl: retry.address }],
  });
  own(async () => {
    assert.ok(
      (await second.close()).complete,
      "Reconstructed public Host must release its resources",
    );
  });
  const early = await readNativeOutbox(database.pool);
  assert.ok(
    early.databaseNowMs < leaseUntilMs,
    "The new Host must initially observe the old lease",
  );
  assert.equal(early.claimGeneration, original.claimGeneration);
  assert.equal(early.publishedAtMs, null);
  const repeated = await retry.observed;
  assert.ok(repeated.status === "observed");
  assert.equal(repeated.publication.eventId, lost.eventId);
  assert.equal(repeated.publication.sequence, lost.sequence);
  assert.equal(repeated.publication.duplicate, true);
  assert.ok(Buffer.from(repeated.publication.body).equals(Buffer.from(lost.body)));

  const settlementDeadline = performance.now() + 5_000;
  let settled = await readNativeOutbox(database.pool);
  while (settled.publishedAtMs === null) {
    signal.throwIfAborted();
    assert.ok(
      performance.now() < settlementDeadline,
      "Matching duplicate PubAck must precede durable settlement",
    );
    await delay(50, undefined, { signal });
    settled = await readNativeOutbox(database.pool);
  }
  assert.equal(settled.immutable, original.immutable);
  assert.equal(settled.claimGeneration, original.claimGeneration + 1n);
  assert.equal(settled.leaseUntilMs, null);
  assert.ok(
    settled.publishedAtMs >= leaseUntilMs,
    "The original lease expired on the real database clock",
  );
  assert.equal(
    await readNativeResolutionReceipt(database.pool),
    receipt,
    "Admission receipt and all original evidence remain unchanged",
  );
  assert.ok(
    Date.now() < originalStatusDeadline && Date.now() < originalProofDeadline,
    "Both original returned deadlines remain live without being reissued",
  );
  const final = (await broker.inspector.streams.info(pubAckStream)).state;
  assert.equal(final.messages, 1);
  assert.equal(final.first_seq, lost.sequence);
  assert.equal(final.last_seq, lost.sequence);
  await awaitReadiness(second.address, 200, signal);
  broker.assertRunning();
}

const interruption = new AbortController();
const interrupt = (): void => {
  interruption.abort(new Error("Native PubAck qualification interrupted"));
};
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
const signal = AbortSignal.any([interruption.signal, AbortSignal.timeout(90_000)]);
const cleanup: (() => Promise<void>)[] = [];
let failed = false;
let failure: Error | undefined;
try {
  await exercise(signal, (close) => {
    cleanup.push(close);
  });
} catch (error) {
  failed = true;
  failure = error instanceof Error ? error : new Error("Native PubAck qualification failed");
} finally {
  let incomplete = false;
  for (const close of cleanup.toReversed()) {
    try {
      await close();
    } catch {
      incomplete = true;
    }
  }
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
  if (incomplete && !failed) {
    failed = true;
    failure = new Error("Native PubAck qualification did not release all owned resources");
  }
}
if (failed) {
  throw failure ?? new Error("Native PubAck qualification failed without a captured error");
}
signal.throwIfAborted();
process.stdout.write(
  JSON.stringify({
    nativeIdentityPublication: "passed",
    transport: "actual-nats-jetstream-and-postgresql",
    lostPubAck: "after-stored-broker-message",
    outboxLease: "original-real-expiry",
    replay: "same-event-body-and-stream-sequence",
    duplicatePubAck: true,
    reconstructedPublicHost: true,
    originalAdmission: "unchanged-and-still-live",
    cleanup: "complete",
  }) + "\n",
);
