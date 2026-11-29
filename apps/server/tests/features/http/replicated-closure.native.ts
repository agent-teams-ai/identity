import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  AccountEligibility,
  ClosureReceiptOutcome,
  IdentityClosureService,
  IdentityErrorDetailSchema,
  IdentityErrorReason,
  IdentityService,
  type AccountReference,
  type ClosureParticipantReference,
} from "@agent-teams/identity-contracts";
import { Pool } from "pg";
import { qualifyDatabaseOutage } from "./database-outage.js";
import { startNativeDatabaseRelay, type NativeDatabaseRelay } from "./native-database-relay.js";
import { startNativeServer, type NativeServerProcess } from "./native-server-process.js";
import { loseCommittedTerminalResponse } from "./terminal-response-loss.js";

const execute = promisify(execFile);
const interruption = new AbortController();
const interrupt = (): void => {
  interruption.abort(new Error("Native replica fixture interrupted"));
};
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
const signal = AbortSignal.any([interruption.signal, AbortSignal.timeout(90_000)]);
const logicalKey = "native-process-receipt-login-1";
const authority = (token: string) => ({
  headers: { authorization: `Bearer ${token}` },
  signal,
  timeoutMs: 5_000,
});
const transport = (baseUrl: string) =>
  createConnectTransport({
    baseUrl,
    httpVersion: "1.1",
    useBinaryFormat: false,
    defaultTimeoutMs: 5_000,
  });

async function fixture(
  name: "keycloak-credentials" | "account-lifecycle",
  args: readonly string[] = [],
) {
  try {
    const result = await execute(
      process.execPath,
      [resolve(`.test-build/packages/identity/tests/features/account/${name}.native.js`), ...args],
      { env: process.env, encoding: "utf8", timeout: 30_000, maxBuffer: 65_536, signal },
    );
    const value: unknown = JSON.parse(result.stdout);
    return value;
  } catch {
    throw new Error(`Native replica fixture dependency failed: ${name}`);
  }
}

async function credentials() {
  const value = await fixture("keycloak-credentials");
  assert.ok(
    typeof value === "object" &&
      value !== null &&
      "accessToken" in value &&
      typeof value.accessToken === "string" &&
      "workloadToken" in value &&
      typeof value.workloadToken === "string" &&
      "terminalToken" in value &&
      typeof value.terminalToken === "string",
  );
  return { human: value.accessToken, workload: value.workloadToken, terminal: value.terminalToken };
}

async function originalReceipt(pool: Pool, account: AccountReference): Promise<string> {
  const result = await pool.query<{
    snapshot: string;
    proof_valid_until_ms: string;
    status_valid_until_ms: string;
  }>(
    `SELECT row_to_json(receipt)::text AS snapshot, proof_valid_until_ms, status_valid_until_ms
      FROM identity_resolution_receipts AS receipt
      WHERE authority_id = 'keycloak-primary' AND consumer_id = 'gettok'
        AND receipt_key = $1 AND account_id = $2 AND authority_incarnation = $3`,
    [logicalKey, account.accountId, account.authorityIncarnation],
  );
  assert.equal(result.rows.length, 1, "Both processes retain exactly one original receipt");
  const row = result.rows[0];
  assert.ok(
    row !== undefined &&
      BigInt(row.proof_valid_until_ms) > BigInt(Date.now() + 5_000) &&
      BigInt(row.status_valid_until_ms) > BigInt(Date.now() + 5_000),
    "Original proof and status deadlines remain live; refusals cannot be attributed to expiry",
  );
  return row.snapshot;
}

async function committedReceipt(
  pool: Pool,
  participant: ClosureParticipantReference,
): Promise<void> {
  assert.ok(participant.account !== undefined);
  const result = await pool.query<{
    authority_incarnation: string;
    account_id: string;
    consumer_id: string;
    closure_revision: string;
    participant_generation: string;
    status: string;
  }>(
    `SELECT account.authority_incarnation, item.account_id, item.consumer_id,
        item.closure_revision, item.participant_generation, item.status
      FROM identity_closure_participants AS item
      JOIN identity_accounts AS account ON account.account_id = item.account_id
      WHERE item.account_id = $1 AND item.consumer_id = 'gettok'`,
    [participant.account.accountId],
  );
  assert.deepEqual(
    result.rows,
    [
      {
        authority_incarnation: participant.account.authorityIncarnation,
        account_id: participant.account.accountId,
        consumer_id: "gettok",
        closure_revision: participant.closureRevision.toString(),
        participant_generation: participant.participantGeneration.toString(),
        status: "repair-required",
      },
    ],
    "A separate PostgreSQL connection observes the exact committed outcome before loss",
  );
}

async function findParticipant(
  client: Client<typeof IdentityClosureService>,
  token: string,
  account: AccountReference,
  state: "pending" | "repair",
): Promise<ClosureParticipantReference | undefined> {
  let afterAccountId = "";
  for (let page = 0; page < 8; page += 1) {
    const request = { limit: 16, afterAccountId };
    const response =
      state === "pending"
        ? await client.listPendingClosures(request, authority(token))
        : await client.listRepairRequiredClosures(request, authority(token));
    const own = response.participants.find((item) => item.account?.accountId === account.accountId);
    if (own !== undefined) {
      assert.deepEqual(own.account, account);
      return own;
    }
    if (response.nextAfterAccountId === "") {
      return undefined;
    }
    assert.ok(response.nextAfterAccountId > afterAccountId, "Bounded terminal page advances");
    afterAccountId = response.nextAfterAccountId;
  }
  throw new Error("Native replica terminal search exceeded its TEST page bound");
}

async function replay(
  child: NativeServerProcess,
  participant: ClosureParticipantReference,
  tokens: Awaited<ReturnType<typeof credentials>>,
): Promise<void> {
  const client = createClient(IdentityClosureService, transport(child.address));
  const receipt = { participant, outcome: ClosureReceiptOutcome.REPAIR_REQUIRED };
  assert.equal((await client.reportClosure(receipt, authority(tokens.terminal))).accepted, true);
  assert.ok(participant.account !== undefined);
  assert.equal(
    await findParticipant(client, tokens.terminal, participant.account, "pending"),
    undefined,
  );
  assert.deepEqual(
    await findParticipant(client, tokens.terminal, participant.account, "repair"),
    participant,
  );
  await assert.rejects(
    client.reportClosure(
      { participant, outcome: ClosureReceiptOutcome.ERASED },
      authority(tokens.terminal),
    ),
    (error: unknown) => error instanceof ConnectError && error.code === Code.PermissionDenied,
  );
  const ordinary = createClient(IdentityService, transport(child.address));
  assert.equal(
    (await ordinary.getAccountStatus({ account: participant.account }, authority(tokens.workload)))
      .status?.eligibility,
    AccountEligibility.CLOSED,
  );
  await assert.rejects(
    ordinary.resolveSelf({ idempotencyKey: logicalKey }, authority(tokens.human)),
    (error: unknown) =>
      error instanceof ConnectError &&
      error.code === Code.FailedPrecondition &&
      error.findDetails(IdentityErrorDetailSchema)[0]?.reason ===
        IdentityErrorReason.ACCOUNT_CLOSED,
  );
  child.assertRunning();
}

const databaseUrl = process.env.IDENTITY_TEST_DATABASE_URL;
assert.ok(databaseUrl !== undefined);
const database = new URL(databaseUrl);
assert.ok(
  ["postgres:", "postgresql:"].includes(database.protocol) &&
    ["127.0.0.1", "[::1]"].includes(database.hostname) &&
    database.pathname === "/identity_test" &&
    database.search === "" &&
    database.hash === "",
  "Only the current isolated native database is admitted",
);
const issuer = process.env.IDENTITY_TEST_ISSUER;
assert.equal(issuer, "http://127.0.0.1:18080/realms/identity-test");
const environment = {
  IDENTITY_DATABASE_URL: databaseUrl,
  IDENTITY_ISSUER: issuer,
  IDENTITY_HOST: "127.0.0.1",
  IDENTITY_PORT: "0",
  IDENTITY_TEST_MODE: "true",
  IDENTITY_AUTHORITY_INCARNATION: "keycloak-test-v1",
  IDENTITY_CLIENTS_JSON: JSON.stringify([
    {
      kind: "human",
      clientId: "gettok-test-bff",
      consumerId: "gettok",
      providerControlPolicyId: "gettok-ordinary-login",
      policyVersion: "1",
    },
    { kind: "workload", clientId: "gettok-test-workload", consumerId: "gettok" },
    { kind: "terminal-workload", clientId: "gettok-test-terminal", consumerId: "gettok" },
  ]),
};
const pool = new Pool({
  connectionString: databaseUrl,
  max: 2,
  connectionTimeoutMillis: 2_000,
  query_timeout: 5_000,
});
const processes: NativeServerProcess[] = [];
const relays: NativeDatabaseRelay[] = [];
let fault: Awaited<ReturnType<typeof loseCommittedTerminalResponse>> | undefined;

try {
  const tokens = await credentials();
  const firstDatabase = await startNativeDatabaseRelay(databaseUrl);
  relays.push(firstDatabase);
  const firstEnvironment = { ...environment, IDENTITY_DATABASE_URL: firstDatabase.databaseUrl };
  const first = await startNativeServer(firstEnvironment, signal);
  processes.push(first);
  const secondDatabase = await startNativeDatabaseRelay(databaseUrl);
  relays.push(secondDatabase);
  const second = await startNativeServer(
    { ...environment, IDENTITY_DATABASE_URL: secondDatabase.databaseUrl },
    signal,
  );
  processes.push(second);
  assert.notEqual(first.pid, second.pid, "Two separate operating-system processes serve together");
  assert.notEqual(first.address, second.address);
  const replicas = [
    {
      process: first,
      relay: firstDatabase,
      client: createClient(IdentityService, transport(first.address)),
    },
    {
      process: second,
      relay: secondDatabase,
      client: createClient(IdentityService, transport(second.address)),
    },
  ];
  const receipts = await Promise.all(
    replicas.map(({ client }) =>
      client.resolveSelf({ idempotencyKey: logicalKey }, authority(tokens.human)),
    ),
  );
  const original = receipts[0];
  assert.ok(original?.status?.account !== undefined && original.admission !== undefined);
  assert.deepEqual(
    receipts[1],
    original,
    "Replicas preserve the original proof and status deadlines",
  );
  const account = original.status.account;
  assert.equal(account.authorityIncarnation, "keycloak-test-v1");
  const snapshot = await originalReceipt(pool, account);
  await qualifyDatabaseOutage(replicas, original.status, tokens.workload, signal, async () => {
    assert.ok(
      (await originalReceipt(pool, account)) === snapshot,
      "Database outage and recovery preserve the exact original receipt without new admission",
    );
  });
  const closed = await fixture("account-lifecycle", [
    account.accountId,
    account.authorityIncarnation,
    "close",
    original.status.accountRevision.toString(),
  ]);
  assert.deepEqual(closed, { action: "close", committed: true });
  const closure = createClient(IdentityClosureService, transport(first.address));
  const participant = await findParticipant(closure, tokens.terminal, account, "pending");
  assert.ok(participant !== undefined && participant.manifestVersion === 1);
  fault = await loseCommittedTerminalResponse(first.address, () =>
    committedReceipt(pool, participant),
  );
  const lossy = createClient(IdentityClosureService, transport(fault.address));
  await Promise.all([
    fault.completed,
    assert.rejects(
      lossy.reportClosure(
        { participant, outcome: ClosureReceiptOutcome.REPAIR_REQUIRED },
        authority(tokens.terminal),
      ),
      (error: unknown) => error instanceof ConnectError && error.code === Code.Aborted,
    ),
  ]);
  first.assertRunning();
  second.assertRunning();
  await first.stop();
  await replay(second, participant, tokens);
  const restarted = await startNativeServer(firstEnvironment, signal);
  processes.push(restarted);
  assert.notEqual(restarted.pid, first.pid, "Restart readiness belongs to a new owned process");
  await replay(restarted, participant, tokens);
  await committedReceipt(pool, participant);
  assert.ok(
    (await originalReceipt(pool, account)) === snapshot,
    "Restart and terminal replay never rewrite original admission timestamps or deadlines",
  );
} finally {
  const results = await Promise.allSettled([
    ...(fault === undefined ? [] : [fault.close()]),
    ...processes.map((child) => child.stop()),
  ]);
  // Public processes finish before their owned database transports are removed.
  results.push(...(await Promise.allSettled(relays.map((relay) => relay.close()))));
  results.push(...(await Promise.allSettled([pool.end()])));
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
  assert.ok(
    results.every((result) => result.status === "fulfilled"),
    "Every owned Identity process, proxy request, database relay and socket completes cleanup",
  );
}
signal.throwIfAborted();
process.stdout.write(
  `${JSON.stringify({
    nativeIdentityProcesses: "passed",
    processCount: 2,
    databaseTransportOutage: "unavailable-on-both-processes",
    databaseTransportRecovery: "original-receipt-preserved",
    committedTerminalResponseLoss: "passed",
    restartedExactReceiptReplay: "passed",
    originalAdmissionDeadline: "preserved",
    transport: "actual-connect-and-tcp",
    persistence: "actual-postgresql",
    consumerFenceRecovery: "not-qualified",
  })}\n`,
);
