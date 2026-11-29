import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Pool } from "pg";

export interface NativeOutboxState {
  readonly eventId: string;
  readonly accountId: string;
  readonly consumerId: string;
  readonly kind: string;
  readonly revision: bigint;
  readonly epoch: bigint;
  readonly generation: bigint;
  readonly occurredAtMs: number;
  readonly immutable: string;
  readonly claimGeneration: bigint;
  readonly leaseUntilMs: number | null;
  readonly publishedAtMs: number | null;
  readonly databaseNowMs: number;
}

interface StoredState {
  readonly event_id: string;
  readonly account_id: string;
  readonly consumer_id: string;
  readonly kind: string;
  readonly account_revision: string;
  readonly security_epoch: string;
  readonly attachment_generation: string;
  readonly observed_at_ms: string;
  readonly immutable: string;
  readonly claim_generation: string;
  readonly claimed_until_ms: string | null;
  readonly published_at_ms: string | null;
  readonly now_ms: string;
}

function positiveMilliseconds(value: string): number {
  const parsed = Number(value);
  assert.ok(Number.isSafeInteger(parsed) && parsed > 0);
  return parsed;
}

/** Reads exact storage facts; no fixture SQL changes a claim or a clock. */
export async function readNativeOutbox(pool: Pool): Promise<NativeOutboxState> {
  const result = await pool.query<StoredState>(
    "SELECT event_id::text, account_id::text, consumer_id, kind, account_revision, security_epoch, " +
      "attachment_generation, observed_at_ms, claim_generation, claimed_until_ms, published_at_ms, " +
      "(to_jsonb(event) - 'claim_generation' - 'claimed_until_ms' - 'published_at_ms')::text AS immutable, " +
      "floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms FROM identity_outbox AS event",
  );
  assert.equal(result.rows.length, 1, "The owned schema contains one genuine publication");
  const row = result.rows[0];
  assert.ok(row !== undefined);

  return {
    eventId: row.event_id,
    accountId: row.account_id,
    consumerId: row.consumer_id,
    kind: row.kind,
    revision: BigInt(row.account_revision),
    epoch: BigInt(row.security_epoch),
    generation: BigInt(row.attachment_generation),
    occurredAtMs: positiveMilliseconds(row.observed_at_ms),
    immutable: row.immutable,
    claimGeneration: BigInt(row.claim_generation),
    leaseUntilMs: row.claimed_until_ms === null ? null : positiveMilliseconds(row.claimed_until_ms),
    publishedAtMs: row.published_at_ms === null ? null : positiveMilliseconds(row.published_at_ms),
    databaseNowMs: positiveMilliseconds(row.now_ms),
  };
}

/** Retains the whole original receipt as an independent immutable replay oracle. */
export async function readNativeResolutionReceipt(pool: Pool): Promise<string> {
  const result = await pool.query<{ readonly receipt: string }>(
    "SELECT to_jsonb(receipt)::text AS receipt FROM identity_resolution_receipts AS receipt",
  );
  assert.equal(result.rows.length, 1, "The isolated native login owns one original receipt");
  const receipt = result.rows[0]?.receipt;
  assert.ok(receipt !== undefined && receipt.length > 0);
  return receipt;
}

/**
 * Creates only a newly named schema inside the established disposable database.
 * Its connections use an exact search path and the existing migration verbatim;
 * cleanup occurs after both public Hosts and relay operations have joined.
 */
export async function createNativeOutboxDatabase() {
  const raw = process.env.IDENTITY_TEST_DATABASE_URL;
  assert.ok(raw !== undefined);
  const base = new URL(raw);
  assert.ok(
    ["postgres:", "postgresql:"].includes(base.protocol) &&
      ["127.0.0.1", "[::1]"].includes(base.hostname) &&
      base.pathname === "/identity_test" &&
      base.search === "" &&
      base.hash === "",
    "Only the owned loopback TEST database is admitted",
  );
  const schema = "native_puback_" + randomUUID().replaceAll("-", "");
  assert.match(schema, /^native_puback_[a-f0-9]{32}$/u);
  const quoted = '"' + schema + '"';
  const admin = new Pool({
    connectionString: raw,
    max: 1,
    connectionTimeoutMillis: 2_000,
    query_timeout: 5_000,
    statement_timeout: 4_000,
  });
  let invalid = false;
  admin.on("error", () => {
    invalid = true;
  });
  let created = false;
  let owned: Pool | undefined;
  let transferred = false;
  const drop = async (): Promise<void> => {
    if (created) {
      await admin.query("DROP SCHEMA " + quoted + " CASCADE");
      created = false;
      const absent = await admin.query<{ readonly count: string }>(
        "SELECT count(*) FROM pg_namespace WHERE nspname=$1",
        [schema],
      );
      assert.equal(absent.rows[0]?.count, "0", "Only the owned TEST schema was removed");
    }
  };
  try {
    await admin.query("CREATE SCHEMA " + quoted);
    created = true;
    const url = new URL(raw);
    url.searchParams.set("options", "-c search_path=" + schema);
    const pool = new Pool({
      connectionString: url.href,
      max: 2,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
      statement_timeout: 4_000,
    });
    owned = pool;
    pool.on("error", () => {
      invalid = true;
    });
    const path = await pool.query<{ readonly schema: string }>("SELECT current_schema() AS schema");
    assert.equal(
      path.rows[0]?.schema,
      schema,
      "Fixture and public Host share the exact owned schema",
    );
    const migration = await readFile(
      resolve(
        process.cwd(),
        "packages/identity/src/features/account/adapters/outbound/migrations/0001_accounts.sql",
      ),
      "utf8",
    );
    const transaction = await pool.connect();
    try {
      await transaction.query("BEGIN");
      await transaction.query(migration);
      await transaction.query("COMMIT");
    } catch {
      await transaction.query("ROLLBACK");
      throw new Error("Owned native schema migration failed");
    } finally {
      transaction.release();
    }
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> =>
      (closing ??= (async () => {
        try {
          await pool.end();
          await drop();
          assert.ok(!invalid, "Native database owners remained healthy");
        } finally {
          await admin.end();
        }
      })());
    transferred = true;
    return { databaseUrl: url.href, pool, close };
  } finally {
    if (!transferred) {
      try {
        await owned?.end();
        await drop();
      } finally {
        await admin.end();
      }
    }
  }
}
