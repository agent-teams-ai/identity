import assert from "node:assert/strict";
import { Code, ConnectError, type Client } from "@connectrpc/connect";
import {
  AccountEligibility,
  type AccountStatusEvidence,
  type IdentityService,
} from "@agent-teams/identity-contracts";
import type { NativeDatabaseRelay } from "./native-database-relay.js";
import type { NativeServerProcess } from "./native-server-process.js";

interface Replica {
  readonly process: NativeServerProcess;
  readonly relay: NativeDatabaseRelay;
  readonly client: Client<typeof IdentityService>;
}

/** Keeps the first refusal while joining every request under its original deadline. */
async function joinAll(work: readonly Promise<void>[]): Promise<void> {
  const failures: unknown[] = [];
  await Promise.allSettled(
    work.map(async (request) => {
      try {
        await request;
      } catch (error) {
        if (failures.length === 0) {
          failures.push(error);
        }
        throw error;
      }
    }),
  );
  if (failures.length !== 0) {
    const error = failures[0];
    if (error instanceof Error) {
      throw error;
    }
    throw new Error("Native database observation failed with an unexpected rejection");
  }
}

function accountFacts(status: AccountStatusEvidence) {
  assert.ok(
    status.account !== undefined &&
      status.authenticationCutoff !== undefined &&
      status.reattachmentCutoff !== undefined,
  );
  return {
    account: status.account,
    consumerId: status.consumerId,
    eligibility: status.eligibility,
    accountRevision: status.accountRevision,
    securityEpoch: status.securityEpoch,
    attachmentGeneration: status.attachmentGeneration,
    authenticationCutoff: status.authenticationCutoff,
    reattachmentCutoff: status.reattachmentCutoff,
  };
}

async function health(
  child: NativeServerProcess,
  ready: boolean,
  signal: AbortSignal,
): Promise<void> {
  const options: RequestInit = {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    redirect: "error",
  };
  for (const observation of [
    { path: "ready", status: ready ? 200 : 503, body: { ready } },
    { path: "live", status: 200, body: { live: true } },
  ]) {
    const response = await fetch(`${child.address}/health/${observation.path}`, options);
    try {
      assert.equal(response.status, observation.status);
      assert.deepEqual(await response.json(), observation.body);
    } finally {
      if (!response.bodyUsed) {
        await response.body?.cancel();
      }
    }
  }
  child.assertRunning();
}

/** Exercises actual public processes and PostgreSQL transport, without renewing admission. */
export async function qualifyDatabaseOutage(
  replicas: readonly Replica[],
  original: AccountStatusEvidence,
  workloadToken: string,
  parent: AbortSignal,
  verifyOriginalReceipt: () => Promise<void>,
): Promise<void> {
  assert.equal(replicas.length, 2);
  assert.ok(original.account !== undefined && original.eligibility === AccountEligibility.ACTIVE);
  const account = original.account;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(20_000)]);
  const options = {
    headers: { authorization: `Bearer ${workloadToken}` },
    signal,
    timeoutMs: 5_000,
  };
  const expected = accountFacts(original);
  const observe = async (replica: Replica): Promise<void> => {
    const response = await replica.client.getAccountStatus({ account }, options);
    assert.ok(response.status !== undefined);
    assert.deepEqual(accountFacts(response.status), expected, "The original account facts persist");
  };
  await verifyOriginalReceipt();
  await joinAll(replicas.map((replica) => health(replica.process, true, signal)));
  // A finite 16-request wave is an availability witness, not a production load target.
  await joinAll(replicas.flatMap((replica) => Array.from({ length: 8 }, () => observe(replica))));
  const before = replicas.map((replica) => {
    const observed = replica.relay.snapshot();
    assert.ok(observed.connected > 0 && observed.clientBytes > 0 && observed.serverBytes > 0);
    assert.ok(observed.active > 0, "The outage starts from real live PostgreSQL connections");
    return observed;
  });
  await verifyOriginalReceipt();
  await joinAll(replicas.map((replica) => replica.relay.disconnect()));
  for (const replica of replicas) {
    assert.equal(replica.relay.snapshot().active, 0);
  }
  await joinAll(replicas.map((replica) => health(replica.process, false, signal)));
  await joinAll(
    replicas.flatMap((replica) =>
      Array.from({ length: 8 }, async () => {
        await assert.rejects(
          replica.client.getAccountStatus({ account }, options),
          (error: unknown) => error instanceof ConnectError && error.code === Code.Unavailable,
          "A database outage cannot return stale ACTIVE evidence or a timeout substitute",
        );
      }),
    ),
  );
  signal.throwIfAborted();
  await verifyOriginalReceipt();
  for (const [index, replica] of replicas.entries()) {
    replica.process.assertRunning();
    const observed = replica.relay.snapshot();
    const prior = before[index];
    assert.ok(prior !== undefined);
    assert.equal(observed.connected, prior.connected, "No new upstream crosses the disabled relay");
    assert.equal(observed.active, 0);
    assert.ok(
      observed.accepted > prior.accepted,
      "Public calls attempted real database connections",
    );
  }
  await joinAll(replicas.map((replica) => replica.relay.reconnect()));
  await joinAll(replicas.map((replica) => health(replica.process, true, signal)));
  await verifyOriginalReceipt();
  await joinAll(replicas.map(observe));
  await verifyOriginalReceipt();
  for (const [index, replica] of replicas.entries()) {
    replica.process.assertRunning();
    const observed = replica.relay.snapshot();
    const prior = before[index];
    assert.ok(prior !== undefined);
    assert.ok(observed.connected > prior.connected && observed.active > 0);
    assert.ok(observed.clientBytes > prior.clientBytes && observed.serverBytes > prior.serverBytes);
  }
  signal.throwIfAborted();
}
