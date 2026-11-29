import { setTimeout } from "node:timers/promises";
import type { AccountEventDelivery } from "@agent-teams/identity-core";

async function waitForNextDispatch(signal: AbortSignal): Promise<void> {
  try {
    await setTimeout(250, undefined, { signal });
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
}

/**
 * The Host owns one bounded dispatch at a time, iterating only its configured
 * recipients. Every dispatch retains the account use case's durable claim and
 * settlement semantics. Errors affect readiness and fixed diagnostics; a later
 * attempt still uses the retained outbox identity after the lease expires.
 */
export function startEventDelivery(
  delivery: AccountEventDelivery,
  consumers: readonly string[],
  parent: AbortSignal,
) {
  const stop = new AbortController();
  const signal = AbortSignal.any([parent, stop.signal]);
  const failed = new Set<string>();
  const running = consumers.length === 0 ? Promise.resolve() : run();
  async function dispatch(): Promise<void> {
    for (const consumer of consumers) {
      if (signal.aborted) {
        return;
      }
      try {
        if ((await delivery.deliverNext(consumer)) === "acknowledged") {
          // An empty poll may only mean the failed claim is still leased.
          // Keep the refusal visible until a retained delivery settles.
          failed.delete(consumer);
        }
      } catch {
        if (!failed.has(consumer)) {
          process.stderr.write("Identity lifecycle delivery is incomplete\n");
        }
        failed.add(consumer);
      }
    }
  }
  async function run(): Promise<void> {
    while (!signal.aborted) {
      await dispatch();
      // One owned wait bounds idle polling and failed attempts. Cancellation
      // ends the wait, while any in-flight dispatch settles before cleanup.
      await waitForNextDispatch(signal);
    }
  }
  return {
    ready: () => !signal.aborted && failed.size === 0 && delivery.ready(),
    close: async () => {
      stop.abort();
      await running;
    },
  };
}
