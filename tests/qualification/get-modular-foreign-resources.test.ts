import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { createIdentity } from "@agent-teams/identity-core";
import type { createScope } from "@get-modular/resources";
import { Pool } from "pg";

void test("the installed Identity entry rejects Resources from a byte-identical foreign copy", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "identity-public-resource-copy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ownEntry = createRequire(import.meta.url).resolve("@get-modular/resources");
  await cp(dirname(ownEntry), join(directory, "dist"), { recursive: true });
  await writeFile(join(directory, "package.json"), '{"type":"module"}');
  const foreignEntry = join(directory, "dist", basename(ownEntry));
  assert.notEqual(foreignEntry, ownEntry);
  assert.deepEqual(await readFile(foreignEntry), await readFile(ownEntry));
  const foreignNamespace: unknown = await import(pathToFileURL(foreignEntry).href);
  assert.ok(
    typeof foreignNamespace === "object" &&
      foreignNamespace !== null &&
      "createScope" in foreignNamespace,
  );
  assert.equal(typeof foreignNamespace.createScope, "function");
  // Exact installed source bytes and the known export authenticate this TEST loader boundary.
  const foreignCreateScope = foreignNamespace.createScope as typeof createScope;
  const pool = new Pool({ host: "127.0.0.1", port: 1 });
  const options: Parameters<typeof createIdentity>[0] = {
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
  t.after(() => pool.end());
  const connect = t.mock.method(pool, "connect", () =>
    assert.fail("No acquisition belongs to a refusal"),
  );
  const foreign = foreignCreateScope({ name: "TEST-foreign" });
  t.after(async () => {
    assert.equal((await foreign.control.close()).complete, true);
  });
  await assert.rejects(
    createIdentity(options, new AbortController().signal, foreign.resources),
    (error: unknown) => {
      assert.ok(error instanceof Error && typeof error.cause === "object" && error.cause !== null);
      const cause = Object.fromEntries(Object.entries(error.cause));
      assert.equal(cause.status, "failed");
      assert.equal(cause.code, "assembly.run.invalid-context");
      assert.equal(cause.phase, "context");
      assert.equal(cause.implementationId, "identity/account-postgres-keycloak");
      assert.deepEqual(cause.created, []);
      return true;
    },
  );
  await assert.rejects(
    createIdentity(options, AbortSignal.abort("TEST"), foreign.resources),
    (error: unknown) => {
      assert.ok(error instanceof Error && typeof error.cause === "object" && error.cause !== null);
      assert.equal(Object.fromEntries(Object.entries(error.cause)).status, "cancelled");
      return true;
    },
  );
  assert.equal(connect.mock.callCount(), 0);
});
