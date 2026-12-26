import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { createScope } from "@get-modular/resources";
import { Pool } from "pg";
import { validateJetStreamRecipient } from "../../../src/features/account/adapters/outbound/jetstream-events.js";
import type { AccountEventPublisher } from "../../../src/features/account/adapters/outbound/jetstream-events.js";
import type { AccountGroupOptions } from "../../../src/features/account/composition/account.module.js";

let acquired = 0;
let releases = 0;
let failRelease = false;
const publisherMock = mock.module(
  new URL("../../../src/features/account/adapters/outbound/jetstream-events.js", import.meta.url),
  {
    exports: {
      validateJetStreamRecipient,
      createJetStreamEventPublisher: async (): Promise<AccountEventPublisher> => {
        acquired += 1;
        return {
          ready: () => true,
          publish: async () => assert.fail("No event publication belongs to composition tests"),
          close: async () => {
            releases += 1;
            if (failRelease) {
              throw new Error("TEST publisher remains owned");
            }
          },
        };
      },
    },
  },
);
after(() => {
  publisherMock.restore();
});
const { createIdentity } = await import("../../../src/composition/identity.root.js");
const pool = new Pool({ host: "127.0.0.1", port: 1 });
const poolConnect = mock.method(pool, "connect", () =>
  assert.fail("Pool is borrowed and stays passive"),
);
const poolEnd = mock.method(pool, "end", async () =>
  assert.fail("A module cannot close its borrowed pool"),
);
after(async () => {
  poolConnect.mock.restore();
  poolEnd.mock.restore();
  await pool.end();
});

const options: AccountGroupOptions = {
  pool,
  newId: () => "TEST",
  policy: { statusBudgetMs: 60_000, maximumClockSkewMs: 5_000, allowedProofPolicyVersions: ["1"] },
  authentication: {
    issuer: "https://identity.test/realms/TEST",
    authorityId: "TEST",
    authorityIncarnation: "TEST",
    clients: [{ kind: "workload", clientId: "TEST-workload", consumerId: "gettok" }],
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

await test("the JS delivery guard rejects missing ownership before acquisition", async () => {
  await assert.rejects(
    async () => {
      const construction: unknown = Reflect.apply(createIdentity, undefined, [
        options,
        new AbortController().signal,
      ]);
      await construction;
    },
    { name: "TypeError", message: "Lifecycle delivery requires its owning resource scope" },
  );
  assert.equal(acquired, 0);
});

await test("construction cancellation and a closed scope cannot acquire a publisher", async () => {
  const scope = createScope({ name: "TEST-cancelled" });
  try {
    await assert.rejects(
      createIdentity(options, AbortSignal.abort("TEST"), scope.resources),
      /cancelled/u,
    );
    assert.equal(acquired, 0);
    assert.equal((await scope.control.close()).complete, true);
    await assert.rejects(
      createIdentity(options, new AbortController().signal, scope.resources),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /assembly\.run\.(?:factory-threw|invalid-context)/u);
        assert.match(error.message, /identity\/account-postgres-keycloak/u);
        return true;
      },
    );
    assert.equal(acquired, 0);
  } finally {
    assert.equal((await scope.control.close()).complete, true);
  }
});

await test("Account cleanup uses its existing implementation ID and retains failed ownership", async () => {
  const scope = createScope({ name: "TEST-account" });
  try {
    const identity = await createIdentity(options, new AbortController().signal, scope.resources);
    assert.equal(identity.events.ready(), true);
    assert.equal(acquired, 1);
    failRelease = true;
    const report = await scope.control.close();
    assert.equal(report.complete, false);
    assert.deepEqual(
      report.debts.map(({ path, state }) => ({ path, state })),
      [
        {
          path: ["TEST-account", "identity/account-postgres-keycloak", "jetstream-gettok"],
          state: "failed",
        },
      ],
    );
    failRelease = false;
    assert.equal((await scope.control.close()).complete, true);
    assert.equal(releases, 2);
  } finally {
    failRelease = false;
    assert.equal((await scope.control.close()).complete, true);
  }
});

await test("the no-delivery branch remains borrow-only", async () => {
  const scope = createScope({ name: "TEST-borrowed" });
  try {
    const identity = await createIdentity(
      { ...options, delivery: [] },
      new AbortController().signal,
      scope.resources,
    );
    assert.equal(identity.events.ready(), true);
    assert.equal(acquired, 1);
  } finally {
    assert.equal((await scope.control.close()).complete, true);
  }
});
