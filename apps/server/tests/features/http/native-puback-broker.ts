import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import {
  DiscardPolicy,
  RetentionPolicy,
  StorageType,
  jetstreamManager,
  type JetStreamManager,
} from "@nats-io/jetstream";
import { startNativeNatsProcess } from "./native-nats-process.js";

export const pubAckStream = "PUBACK_IDENTITY";
export const pubAckSubject = "identity.lifecycle.v1.gettok";
const secret = (): string => randomBytes(32).toString("hex");

export interface NativePubAckBroker {
  readonly recipient: {
    readonly consumerId: "gettok";
    readonly serverUrl: string;
    readonly user: string;
    readonly password: string;
    readonly stream: string;
    readonly testMode: true;
  };
  readonly inspector: JetStreamManager;
  readonly assertRunning: () => void;
  readonly close: () => Promise<void>;
}

/** Uses the same verified binary owner but an exclusively owned TEST account. */
export async function createNativePubAckBroker(signal: AbortSignal): Promise<NativePubAckBroker> {
  const setupSecret = secret();
  const publisherSecret = secret();
  const inspectorSecret = secret();
  const process = await startNativeNatsProcess(
    {
      accounts: {
        PUBACK: {
          jetstream: "enabled",
          users: [
            {
              user: "puback-setup",
              password: setupSecret,
              permissions: { publish: { allow: [">"] }, subscribe: { allow: [">"] } },
            },
            {
              user: "puback-publisher",
              password: publisherSecret,
              permissions: {
                publish: { allow: [pubAckSubject] },
                subscribe: { allow: ["_INBOX.identity.publisher.gettok.>"] },
              },
            },
            {
              user: "puback-inspector",
              password: inspectorSecret,
              permissions: {
                publish: {
                  allow: [
                    "$JS.API.STREAM.INFO." + pubAckStream,
                    "$JS.API.STREAM.MSG.GET." + pubAckStream,
                  ],
                },
                subscribe: { allow: ["_INBOX.identity.puback-inspector.>"] },
              },
            },
          ],
        },
      },
    },
    signal,
  );
  const connections: NatsConnection[] = [];
  let transferred = false;
  try {
    const setup = await ready(process.address, setupSecret, process.assertRunning, signal);
    connections.push(setup);
    const manager = await jetstreamManager(setup, { timeout: 3_000 });
    await manager.streams.add({
      name: pubAckStream,
      subjects: [pubAckSubject],
      storage: StorageType.File,
      retention: RetentionPolicy.Limits,
      discard: DiscardPolicy.New,
      max_msgs: 16,
      max_bytes: 1_048_576,
      max_msg_size: 8_192,
      max_age: 0,
      duplicate_window: 60_000_000_000,
      num_replicas: 1,
    });
    assert.equal((await manager.streams.info(pubAckStream)).state.messages, 0);
    await setup.close();
    const inspection = await connect({
      servers: process.address,
      user: "puback-inspector",
      pass: inspectorSecret,
      inboxPrefix: "_INBOX.identity.puback-inspector",
      timeout: 3_000,
      reconnect: false,
      ignoreClusterUpdates: true,
    });
    connections.push(inspection);
    // This credential has only the two read APIs. No account-management probe or
    // resource mutation is performed through the independent inspection owner.
    const inspector = await jetstreamManager(inspection, { timeout: 3_000, checkAPI: false });
    assert.equal((await inspector.streams.info(pubAckStream)).state.messages, 0);
    process.assertRunning();
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> =>
      (closing ??= (async () => {
        const result = await Promise.allSettled(
          connections.map(async (connection) => connection.close()),
        );
        await process.stop();
        assert.ok(
          result.every((item) => item.status === "fulfilled"),
          "PubAck broker connections must close",
        );
      })());
    transferred = true;
    return {
      recipient: {
        consumerId: "gettok",
        serverUrl: process.address,
        user: "puback-publisher",
        password: publisherSecret,
        stream: pubAckStream,
        testMode: true,
      },
      inspector,
      assertRunning: process.assertRunning,
      close,
    };
  } finally {
    if (!transferred) {
      const result = await Promise.allSettled(
        connections.map(async (connection) => connection.close()),
      );
      await process.stop();
      assert.ok(
        result.every((item) => item.status === "fulfilled"),
        "PubAck setup connections must close",
      );
    }
  }
}

async function ready(
  address: string,
  password: string,
  assertRunning: () => void,
  signal: AbortSignal,
): Promise<NatsConnection> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    signal.throwIfAborted();
    assertRunning();
    try {
      return await connect({
        servers: address,
        user: "puback-setup",
        pass: password,
        timeout: 500,
        reconnect: false,
      });
    } catch {
      assert.ok(performance.now() < deadline, "PubAck TEST broker did not become ready");
      await delay(50, undefined, { signal });
    }
  }
}
