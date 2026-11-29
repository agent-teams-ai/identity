import assert from "node:assert/strict";
import { createConnection, createServer, type Socket } from "node:net";

interface Frame {
  readonly bytes: Buffer;
  readonly fields: readonly string[];
  readonly payload: Buffer;
  readonly headerBytes: number;
}
export interface ObservedPublication {
  readonly eventId: string;
  readonly body: Uint8Array;
  readonly stream: string;
  readonly sequence: number;
  readonly duplicate: boolean;
  readonly elapsedMilliseconds: number;
}
export type PublicationObservation =
  | { readonly status: "observed"; readonly publication: ObservedPublication }
  | { readonly status: "failed" };

export interface NativePubAckRelay {
  readonly address: string;
  readonly observed: Promise<PublicationObservation>;
  readonly close: () => Promise<void>;
}

interface Request {
  readonly reply: string;
  readonly eventId: string;
  readonly body: Uint8Array;
  readonly started: number;
}

function frame(buffer: Buffer): { readonly value: Frame; readonly consumed: number } | undefined {
  const lineEnd = buffer.indexOf("\r\n");
  if (lineEnd < 0) {
    assert.ok(buffer.byteLength <= 8_192, "Native NATS control line is bounded");
    return undefined;
  }
  assert.ok(lineEnd <= 8_192, "Native NATS control line is bounded");
  const fields = buffer.subarray(0, lineEnd).toString("ascii").trim().split(/\s+/u);
  const command = fields[0];
  assert.ok(command !== undefined);
  let size = 0;
  let headerBytes = 0;
  if (["PUB", "HPUB", "MSG", "HMSG"].includes(command)) {
    const sizeField = fields.at(-1);
    assert.ok(sizeField !== undefined && /^\d+$/u.test(sizeField));
    size = Number(sizeField);
    assert.ok(Number.isSafeInteger(size) && size <= 16_384, "Native NATS payload is bounded");
    if (command === "HPUB" || command === "HMSG") {
      const headerField = fields.at(-2);
      assert.ok(headerField !== undefined && /^\d+$/u.test(headerField));
      headerBytes = Number(headerField);
      assert.ok(Number.isSafeInteger(headerBytes) && headerBytes >= 12 && headerBytes <= size);
    }
    const consumed = lineEnd + 2 + size + 2;
    if (buffer.byteLength < consumed) {
      return undefined;
    }
    assert.ok(buffer.subarray(consumed - 2, consumed).equals(Buffer.from("\r\n")));
    return {
      value: {
        bytes: Buffer.from(buffer.subarray(0, consumed)),
        fields,
        payload: Buffer.from(buffer.subarray(lineEnd + 2, consumed - 2)),
        headerBytes,
      },
      consumed,
    };
  }
  const consumed = lineEnd + 2;
  return {
    value: {
      bytes: Buffer.from(buffer.subarray(0, consumed)),
      fields,
      payload: Buffer.alloc(0),
      headerBytes,
    },
    consumed,
  };
}

async function frames(socket: Socket, consume: (value: Frame) => Promise<void>): Promise<void> {
  let buffer = Buffer.alloc(0);
  let received = 0;
  for await (const value of socket) {
    assert.ok(Buffer.isBuffer(value), "Native relay accepts only actual socket bytes");
    received += value.byteLength;
    assert.ok(received <= 262_144, "Native relay total traffic is bounded");
    buffer = Buffer.concat([buffer, value]);
    assert.ok(buffer.byteLength <= 65_536, "Native relay buffering is bounded");
    while (buffer.byteLength > 0) {
      const next = frame(buffer);
      if (next === undefined) {
        break;
      }
      buffer = buffer.subarray(next.consumed);
      await consume(next.value);
    }
  }
  assert.equal(buffer.byteLength, 0, "Native relay cannot silently discard a partial frame");
}

function forward(socket: Socket, bytes: Buffer): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    socket.write(bytes, (error) => {
      if (error) {
        reject(new Error("Native relay could not forward actual bytes"));
      } else {
        resolve();
      }
    });
  });
}

function request(value: Frame, subject: string): Request {
  assert.equal(value.fields[0], "HPUB", "Production publication carries immutable ID headers");
  assert.equal(value.fields.length, 5, "Publication has its actual request reply subject");
  assert.equal(value.fields[1], subject);
  const reply = value.fields[2];
  assert.ok(reply !== undefined && reply.startsWith("_INBOX.identity.publisher.gettok."));
  const headers = value.payload.subarray(0, value.headerBytes).toString("utf8");
  assert.ok(headers.startsWith("NATS/1.0\r\n") && headers.endsWith("\r\n\r\n"));
  const identifiers = headers.split("\r\n").filter((line) => /^Nats-Msg-Id:/iu.test(line));
  assert.equal(identifiers.length, 1, "One original message ID is required");
  const identifier = identifiers[0];
  assert.ok(identifier !== undefined);
  const eventId = identifier.slice(identifier.indexOf(":") + 1).trim();
  assert.ok(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(eventId));
  return {
    reply,
    eventId,
    body: Buffer.from(value.payload.subarray(value.headerBytes)),
    started: performance.now(),
  };
}

function publication(value: Frame, original: Request, expectedStream: string): ObservedPublication {
  assert.equal(value.fields[0], "MSG", "The real PubAck is a plain broker response");
  assert.ok(value.payload.byteLength > 0 && value.payload.byteLength <= 1_024);
  const receipt: unknown = JSON.parse(value.payload.toString("utf8"));
  assert.ok(
    typeof receipt === "object" &&
      receipt !== null &&
      "stream" in receipt &&
      receipt.stream === expectedStream &&
      "seq" in receipt &&
      typeof receipt.seq === "number" &&
      Number.isSafeInteger(receipt.seq) &&
      receipt.seq > 0 &&
      (!("duplicate" in receipt) || typeof receipt.duplicate === "boolean"),
  );
  return {
    eventId: original.eventId,
    body: original.body,
    stream: receipt.stream,
    sequence: receipt.seq,
    duplicate: "duplicate" in receipt && receipt.duplicate === true,
    elapsedMilliseconds: performance.now() - original.started,
  };
}

/**
 * Forwards real protocol frames unchanged and observes one matching PubAck.
 * In loss mode, the independent readback must finish before any reply byte is
 * forwarded; only then are both real sockets closed. No response is fabricated.
 */
interface RelayOptions {
  readonly target: string;
  readonly subject: string;
  readonly expectedStream: string;
  readonly drop: boolean;
  readonly verify: (value: ObservedPublication) => Promise<void>;
  readonly signal: AbortSignal;
}

async function forwardConnection(
  downstream: Socket,
  upstream: Socket,
  options: RelayOptions,
  settle: (value: PublicationObservation) => void,
  halt: () => void,
): Promise<void> {
  const { subject, expectedStream, drop, verify, signal } = options;
  let original: Request | undefined;
  let matched = false;
  const outbound = frames(downstream, async (value) => {
    if ((value.fields[0] === "PUB" || value.fields[0] === "HPUB") && value.fields[1] === subject) {
      assert.equal(original, undefined, "One selected publication is observed per connection");
      original = request(value, subject);
    }
    await forward(upstream, value.bytes);
  });
  const inbound = frames(upstream, async (value) => {
    if (original !== undefined && value.fields[1] === original.reply) {
      assert.ok(!matched, "A second matching response cannot replace the selected witness");
      matched = true;
      const result = publication(value, original, expectedStream);
      await verify(result);
      signal.throwIfAborted();
      assert.ok(
        performance.now() - original.started < 4_000,
        "Intentional loss must precede the unchanged real publisher timeout",
      );
      settle({ status: "observed", publication: result });
      if (drop) {
        halt();
        return;
      }
    }
    await forward(downstream, value.bytes);
  });
  try {
    await Promise.race([outbound, inbound]);
  } catch {
    settle({ status: "failed" });
  } finally {
    halt();
    await Promise.allSettled([outbound, inbound]);
    settle({ status: "failed" });
  }
}

export async function createNativePubAckRelay(options: RelayOptions): Promise<NativePubAckRelay> {
  const { target, signal } = options;
  const endpoint = new URL(target);
  assert.ok(
    endpoint.protocol === "nats:" &&
      endpoint.hostname === "127.0.0.1" &&
      endpoint.username === "" &&
      endpoint.password === "" &&
      endpoint.pathname === "" &&
      endpoint.search === "" &&
      endpoint.hash === "" &&
      /^\d+$/u.test(endpoint.port),
  );
  signal.throwIfAborted();
  const sockets = new Set<Socket>();
  const socketClosures: Promise<void>[] = [];
  let settled = false;
  let stopping = false;
  let accepted = false;
  let task: Promise<void> | undefined;
  const { promise: observed, resolve: resolveObservation } =
    Promise.withResolvers<PublicationObservation>();
  const settle = (value: PublicationObservation): void => {
    if (!settled) {
      settled = true;
      resolveObservation(value);
    }
  };
  const halt = (): void => {
    stopping = true;
    for (const socket of sockets) {
      socket.destroy();
    }
  };
  const fail = (): void => {
    settle({ status: "failed" });
    halt();
  };
  const server = createServer((downstream) => {
    if (accepted || stopping) {
      downstream.destroy();
      fail();
      return;
    }
    accepted = true;
    sockets.add(downstream);
    socketClosures.push(
      new Promise<void>((resolve) => {
        downstream.once("close", () => {
          resolve();
        });
      }),
    );
    downstream.on("error", () => {
      settle({ status: "failed" });
    });
    const upstream = createConnection({
      host: endpoint.hostname,
      port: Number(endpoint.port),
      signal,
    });
    sockets.add(upstream);
    socketClosures.push(
      new Promise<void>((resolve) => {
        upstream.once("close", () => {
          resolve();
        });
      }),
    );
    upstream.on("error", () => {
      settle({ status: "failed" });
    });
    task = forwardConnection(downstream, upstream, options, settle, halt);
  });
  server.on("error", fail);
  signal.addEventListener("abort", fail, { once: true });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      halt();
      signal.removeEventListener("abort", fail);
      const listener = new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error && (!("code" in error) || error.code !== "ERR_SERVER_NOT_RUNNING")) {
            reject(new Error("Native relay listener did not close"));
          } else {
            resolve();
          }
        });
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([listener, task, ...socketClosures]),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(new Error("Native relay ownership did not drain"));
            }, 5_000);
          }),
        ]);
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    })());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    signal.throwIfAborted();
    const address = server.address();
    assert.ok(address !== null && typeof address === "object");
    return { address: "nats://127.0.0.1:" + address.port, observed, close };
  } catch {
    await close();
    throw new Error("Native PubAck relay did not acquire its owned listener");
  }
}
