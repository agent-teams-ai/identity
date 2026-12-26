import assert from "node:assert/strict";
import { test } from "node:test";
import { assemblyFor } from "@get-modular/assembly";
import { createScope } from "@get-modular/resources";
import { createHttpEntry } from "../../../src/features/http/composition/http.module.js";
import type { HttpCapabilities } from "../../../src/features/http/composition/http.contracts.js";

const unused = async (): Promise<never> =>
  assert.fail("No request belongs to this construction test");

await test("HTTP entry retains its existing cleanup path and closes the real listener on retry", async (context) => {
  const entry = createHttpEntry({
    ready: async () => true,
    authentication: { authenticate: unused },
    accounts: { resolveSelf: unused, getSelfStatus: unused, getAccountStatus: unused },
    closures: {
      listPendingClosures: unused,
      listRepairRequiredClosures: unused,
      reportClosure: unused,
    },
  });
  const preparation = await assemblyFor<HttpCapabilities>().prepare({
    profileId: "identity/test-http-resource",
    modules: [entry],
    roots: { http: entry },
  });
  assert.equal(preparation.status, "prepared");
  const scope = createScope({ name: "TEST-http" });
  try {
    const outcome = await preparation.prepared.run({
      signal: new AbortController().signal,
      scope: scope.resources,
    });
    assert.equal(outcome.status, "succeeded");
    const host = outcome.roots.http;
    const address = await host.listen({ host: "127.0.0.1", port: 0 });
    const failure = context.mock.method(host, "close", async () => {
      throw new Error("TEST close remains owned");
    });
    const report = await scope.control.close();
    failure.mock.restore();
    assert.equal(report.complete, false);
    assert.deepEqual(
      report.debts.map(({ path, state }) => ({ path, state })),
      [
        {
          path: ["TEST-http", "identity/http-fastify-connect", "fastify-connect"],
          state: "failed",
        },
      ],
    );
    assert.equal((await scope.control.close()).complete, true);
    await assert.rejects(fetch(address, { signal: AbortSignal.timeout(1_000) }));
  } finally {
    context.mock.restoreAll();
    assert.equal((await scope.control.close()).complete, true);
  }
});
