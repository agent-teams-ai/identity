import assert from "node:assert/strict";
import { test } from "node:test";
import { startEventDelivery } from "../../../src/composition/event-delivery.js";

await test(
  "delivery readiness retains uncertainty through empty polls until an acknowledged delivery",
  { timeout: 5_000 },
  async (context) => {
    const stopped = new AbortController();
    const reached = Promise.withResolvers<void>();
    const observations: boolean[] = [];
    let calls = 0;
    const worker = startEventDelivery(
      {
        ready: () => true,
        deliverNext: async () => {
          calls += 1;
          if (calls === 1) {
            throw new Error("Publication acknowledgement was not observed");
          }
          observations.push(worker.ready());
          if (calls === 2) {
            return "empty";
          }
          if (calls === 3) {
            return "acknowledged";
          }
          stopped.abort();
          reached.resolve();
          return "empty";
        },
      },
      ["gettok"],
      AbortSignal.any([stopped.signal, context.signal]),
    );
    const timeout = (): void => {
      reached.resolve();
    };
    context.signal.addEventListener("abort", timeout, { once: true });
    try {
      await reached.promise;
      context.signal.throwIfAborted();
      assert.equal(calls, 4);
      assert.deepEqual(observations, [false, false, true]);
    } finally {
      context.signal.removeEventListener("abort", timeout);
      await worker.close();
    }
    assert.equal(worker.ready(), false, "A stopped owner does not admit delivery work");
  },
);
