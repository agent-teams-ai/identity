import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { connect, type NatsConnection } from "@nats-io/transport-node";
import {
  AckPolicy,
  DeliverPolicy,
  DiscardPolicy,
  ReplayPolicy,
  RetentionPolicy,
  StorageType,
  jetstream,
  jetstreamManager,
} from "@nats-io/jetstream";
import { startNativeNatsProcess, type NativeNatsProcess } from "./native-nats-process.js";

const stream = "GETTOK_IDENTITY";
const durable = "gettok_identity";
const subject = "identity.lifecycle.v1.gettok";
const inspectorInbox = "_INBOX.identity.inspect.gettok";

const secret = (): string => randomBytes(32).toString("hex");

export interface NativeNats {
  readonly recipient: {
    readonly consumerId: "gettok";
    readonly serverUrl: string;
    readonly user: string;
    readonly password: string;
    readonly stream: string;
    readonly testMode: true;
  };
  readonly environment: Readonly<Record<string, string>>;
  readonly close: () => Promise<void>;
}

function user(
  name: string,
  password: string,
  publish: readonly string[],
  subscribe: readonly string[],
) {
  return {
    user: name,
    password,
    permissions: { publish: { allow: publish }, subscribe: { allow: subscribe } },
  };
}

function accountConfiguration(
  secrets: Readonly<Record<"setup" | "publisher" | "consumer" | "inspector" | "other", string>>,
) {
  const reads = [`$JS.API.STREAM.INFO.${stream}`, `$JS.API.CONSUMER.INFO.${stream}.${durable}`];
  return {
    accounts: {
      GETTOK: {
        jetstream: "enabled",
        users: [
          user("identity-setup", secrets.setup, [">"], [">"]),
          user(
            "identity-publisher",
            secrets.publisher,
            [subject],
            ["_INBOX.identity.publisher.gettok.>"],
          ),
          user(
            "gettok-delivery",
            secrets.consumer,
            [
              ...reads,
              `$JS.API.CONSUMER.MSG.NEXT.${stream}.${durable}`,
              `$JS.ACK.${stream}.${durable}.>`,
              `$JS.ACK.*.*.${stream}.${durable}.>`,
            ],
            ["_INBOX.identity.consumer.gettok.>"],
          ),
          user("gettok-inspector", secrets.inspector, reads, [`${inspectorInbox}.>`]),
        ],
      },
      OTHER: {
        jetstream: "enabled",
        users: [user("other-setup", secrets.other, [">"], [">"])],
      },
    },
  };
}

async function setupConnection(
  process: NativeNatsProcess,
  name: string,
  password: string,
  signal: AbortSignal,
): Promise<NatsConnection> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    signal.throwIfAborted();
    process.assertRunning();
    try {
      return await connect({
        servers: process.address,
        user: name,
        pass: password,
        timeout: 500,
        reconnect: false,
      });
    } catch {
      assert.ok(performance.now() < deadline, "Native NATS did not become authenticated and ready");
      await delay(50, undefined, { signal });
    }
  }
}

async function provision(connection: NatsConnection, name: string) {
  const manager = await jetstreamManager(connection, { timeout: 3_000 });
  await manager.streams.add({
    name,
    subjects: [subject],
    storage: StorageType.File,
    retention: RetentionPolicy.Limits,
    discard: DiscardPolicy.New,
    max_msgs: 256,
    max_bytes: 1_048_576,
    max_msg_size: 8_192,
    max_age: 0,
    duplicate_window: 60_000_000_000,
    num_replicas: 1,
  });
  return manager;
}

/**
 * Creates only disposable, preprovisioned broker resources. Product credentials
 * cannot create infrastructure, publish another subject or inspect another stream.
 * The other NATS account owns the same subject spelling in a distinct namespace.
 */
export async function createNativeNats(signal: AbortSignal): Promise<NativeNats> {
  const secrets = {
    setup: secret(),
    publisher: secret(),
    consumer: secret(),
    inspector: secret(),
    other: secret(),
  };
  const process = await startNativeNatsProcess(accountConfiguration(secrets), signal);
  const connections: NatsConnection[] = [];
  let ready = false;
  try {
    const setup = await setupConnection(process, "identity-setup", secrets.setup, signal);
    connections.push(setup);
    const manager = await provision(setup, stream);
    await manager.consumers.add(stream, {
      durable_name: durable,
      filter_subject: subject,
      deliver_policy: DeliverPolicy.All,
      ack_policy: AckPolicy.Explicit,
      replay_policy: ReplayPolicy.Instant,
      ack_wait: 10_000_000_000,
      max_deliver: 5,
      max_ack_pending: 16,
      max_batch: 1,
      max_bytes: 16_384,
      max_expires: 2_000_000_000,
      inactive_threshold: 0,
      num_replicas: 1,
    });
    const other = await setupConnection(process, "other-setup", secrets.other, signal);
    connections.push(other);
    const foreign = await provision(other, "OTHER_IDENTITY");
    const published = await jetstream(other).publish(subject, new Uint8Array([1]), {
      msgID: "native-account-isolation-control",
      timeout: 3_000,
      retries: 1,
      expect: { streamName: "OTHER_IDENTITY" },
    });
    assert.equal(published.stream, "OTHER_IDENTITY");
    assert.equal((await foreign.streams.info("OTHER_IDENTITY")).state.messages, 1);
    assert.equal(
      (await manager.streams.info(stream)).state.messages,
      0,
      "Another authenticated NATS account cannot populate this recipient",
    );
    const restricted = await connect({
      servers: process.address,
      user: "gettok-delivery",
      pass: secrets.consumer,
      inboxPrefix: "_INBOX.identity.consumer.gettok",
      timeout: 3_000,
      reconnect: false,
    });
    connections.push(restricted);
    await restricted.request(`$JS.API.STREAM.INFO.${stream}`, undefined, { timeout: 3_000 });
    await assert.rejects(
      restricted.request("$JS.API.STREAM.INFO.OTHER_IDENTITY", undefined, { timeout: 3_000 }),
    );
    process.assertRunning();
    ready = true;
    return {
      recipient: {
        consumerId: "gettok",
        serverUrl: process.address,
        user: "identity-publisher",
        password: secrets.publisher,
        stream,
        testMode: true,
      },
      environment: {
        GETTOK_NATIVE_NATS_URL: process.address,
        GETTOK_NATIVE_NATS_USER: "gettok-delivery",
        GETTOK_NATIVE_NATS_PASSWORD: secrets.consumer,
        GETTOK_NATIVE_NATS_STREAM: stream,
        GETTOK_NATIVE_NATS_DURABLE: durable,
        GETTOK_NATIVE_NATS_INSPECTOR_USER: "gettok-inspector",
        GETTOK_NATIVE_NATS_INSPECTOR_PASSWORD: secrets.inspector,
      },
      close: async () => process.stop(),
    };
  } finally {
    const closed = await Promise.allSettled(
      connections.map(async (connection) => connection.close()),
    );
    const refused = closed.some((result) => result.status === "rejected");
    if (!ready || refused) {
      await process.stop();
    }
    assert.ok(!refused, "Native provisioning connections must close before custody transfer");
  }
}
