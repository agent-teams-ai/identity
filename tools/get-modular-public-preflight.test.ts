import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { assemblyFor, declareModule, implement } from "@get-modular/assembly";
import { createScope } from "@get-modular/resources";
import { Pool } from "pg";
import {
  createAccountEntry,
  type AccountGroupOptions,
} from "../packages/identity/src/features/account/composition/account.module.js";
import type { AccountCapabilities } from "../packages/identity/src/features/account/composition/account.contracts.js";

await test("public scope preflight rejects missing malformed whole foreign and closed owners before any factory", async () => {
  const ownEntry = createRequire(import.meta.url).resolve("@get-modular/resources");
  const foreignDirectory = await mkdtemp(join(tmpdir(), "identity-public-resource-copy-"));
  await cp(dirname(ownEntry), join(foreignDirectory, "dist"), { recursive: true });
  await writeFile(join(foreignDirectory, "package.json"), '{"type":"module"}');
  const foreignEntry = join(foreignDirectory, "dist", basename(ownEntry));
  assert.notEqual(foreignEntry, ownEntry);
  const foreignNamespace: unknown = await import(pathToFileURL(foreignEntry).href);
  assert.ok(
    typeof foreignNamespace === "object" &&
      foreignNamespace !== null &&
      "createScope" in foreignNamespace,
  );
  assert.equal(typeof foreignNamespace.createScope, "function");
  // Exact installed source bytes and the known export authenticate this TEST loader boundary.
  const foreignCreateScope = foreignNamespace.createScope as typeof createScope;
  // Both copies contain the exact installed public runtime bytes, but own different custody.
  assert.deepEqual(await readFile(foreignEntry), await readFile(ownEntry));
  let calls = 0;
  const pool = new Pool({ host: "127.0.0.1", port: 1 });
  const options: AccountGroupOptions = {
    pool,
    newId: () => "TEST",
    policy: {
      statusBudgetMs: 60_000,
      maximumClockSkewMs: 5_000,
      allowedProofPolicyVersions: ["1"],
    },
    authentication: {
      issuer: "https://identity.test/realms/TEST",
      authorityId: "TEST",
      authorityIncarnation: "TEST",
      clients: [{ kind: "workload", clientId: "TEST", consumerId: "gettok" }],
    },
    delivery: [
      {
        consumerId: "gettok",
        serverUrl: "nats://127.0.0.1:1",
        user: "TEST",
        password: "TEST-only",
        stream: "TEST",
        testMode: true,
      },
    ],
  };
  const account = createAccountEntry(options);
  const sentinel = implement<AccountCapabilities>()(
    declareModule({
      moduleId: "identity/preflight-sentinel",
      implementationId: "identity/aaa-test-sentinel",
      owner: { authority: "identity", path: ["test"] },
      provides: [],
      slots: [],
    }),
    async () => {
      calls += 1;
      return { instance: undefined, capabilities: {} };
    },
  );
  const result = await assemblyFor<AccountCapabilities>().prepare({
    profileId: "identity/test-preflight",
    modules: [sentinel, account],
    roots: { sentinel, account },
  });
  assert.equal(result.status, "prepared");
  const foreignScope = foreignCreateScope({ name: "TEST-foreign" });
  const cancelled = createScope({ name: "TEST-cancelled" });
  const closed = createScope({ name: "TEST-closed" });
  assert.equal((await closed.control.close()).complete, true);
  try {
    for (const runOptions of [
      { signal: new AbortController().signal },
      { signal: new AbortController().signal, scope: {} },
      { signal: new AbortController().signal, scope: cancelled },
      { signal: new AbortController().signal, scope: foreignScope.resources },
      { signal: new AbortController().signal, scope: closed.resources },
    ]) {
      // Hostile JS input intentionally bypasses the static required-scope witness.
      const value: unknown = await Reflect.apply(result.prepared.run, result.prepared, [
        runOptions,
      ]);
      assert.ok(typeof value === "object" && value !== null && !Array.isArray(value));
      const outcome: Record<string, unknown> = Object.fromEntries(Object.entries(value));
      assert.equal(outcome.status, "failed");
      assert.equal(outcome.code, "assembly.run.invalid-context");
      assert.equal(outcome.phase, "context");
      assert.equal(outcome.implementationId, "identity/account-postgres-keycloak");
      assert.deepEqual(outcome.created, []);
      assert.equal(calls, 0);
    }
    const outcome = await result.prepared.run({
      signal: AbortSignal.abort("TEST"),
      scope: foreignScope.resources,
    });
    assert.equal(outcome.status, "cancelled");
    assert.equal(calls, 0);
  } finally {
    assert.equal((await foreignScope.control.close()).complete, true);
    assert.equal((await cancelled.control.close()).complete, true);
    assert.equal((await closed.control.close()).complete, true);
    await pool.end();
    await rm(foreignDirectory, { recursive: true, force: true });
  }
});
