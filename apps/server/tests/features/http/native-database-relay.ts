import assert from "node:assert/strict";
import { createConnection, createServer, type Server, type Socket } from "node:net";

interface RelayState {
  forwarding: boolean;
  closing: boolean;
  failed: boolean;
  accepted: number;
  connected: number;
  clientBytes: number;
  serverBytes: number;
  readonly sockets: Map<Socket, Promise<void>>;
  readonly upstreams: Set<Socket>;
}

export interface NativeDatabaseRelay {
  readonly databaseUrl: string;
  readonly snapshot: () => {
    readonly accepted: number;
    readonly connected: number;
    readonly clientBytes: number;
    readonly serverBytes: number;
    readonly active: number;
  };
  readonly disconnect: () => Promise<void>;
  readonly reconnect: () => Promise<void>;
  readonly close: () => Promise<void>;
}

async function bounded(work: Promise<unknown>): Promise<void> {
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    expired.reject(new Error("Native database relay did not finish within five seconds"));
  }, 5_000);
  try {
    await Promise.race([work, expired.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function own(state: RelayState, socket: Socket): void {
  state.sockets.set(
    socket,
    new Promise<void>((resolve) => {
      socket.once("close", () => {
        state.sockets.delete(socket);
        state.upstreams.delete(socket);
        resolve();
      });
    }),
  );
  // Connection errors are ordinary TCP outcomes at this fault boundary. The
  // public HTTP assertions, rather than a synthetic database reply, decide success.
  socket.on("error", () => {
    socket.destroy();
  });
}

function forward(state: RelayState, incoming: Socket, host: string, port: number): void {
  own(state, incoming);
  state.accepted += 1;
  if (!state.forwarding || state.closing) {
    incoming.destroy();
    return;
  }
  const upstream = createConnection({ host, port });
  own(state, upstream);
  upstream.once("connect", () => {
    state.connected += 1;
    state.upstreams.add(upstream);
  });
  incoming.once("close", () => {
    upstream.destroy();
  });
  upstream.once("close", () => {
    incoming.destroy();
  });
  incoming.on("data", (chunk: unknown) => {
    assert.ok(Buffer.isBuffer(chunk), "PostgreSQL traffic remains uninterpreted bytes");
    state.clientBytes += chunk.length;
  });
  upstream.on("data", (chunk: unknown) => {
    assert.ok(Buffer.isBuffer(chunk), "PostgreSQL traffic remains uninterpreted bytes");
    state.serverBytes += chunk.length;
  });
  incoming.pipe(upstream);
  upstream.pipe(incoming);
}

async function drainSockets(state: RelayState): Promise<void> {
  const completions = [...state.sockets.values()];
  for (const socket of state.sockets.keys()) {
    socket.destroy();
  }
  await bounded(Promise.all(completions));
  assert.equal(state.sockets.size, 0, "Both sides of every database connection physically close");
  assert.equal(state.upstreams.size, 0);
}

async function stop(server: Server, state: RelayState): Promise<void> {
  state.closing = true;
  state.forwarding = false;
  const stopped = server.listening
    ? new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      })
    : Promise.resolve();
  const completions = Promise.allSettled([stopped, drainSockets(state)]);
  await bounded(completions);
  assert.ok(
    (await completions).every((result) => result.status === "fulfilled"),
    "The relay listener and every owned connection complete cleanup",
  );
  assert.ok(!server.listening && !state.failed, "Owned database relay finishes cleanup");
}

/** Forwards only this fixture's loopback PostgreSQL bytes; it never decodes or fabricates them. */
export async function startNativeDatabaseRelay(databaseUrl: string): Promise<NativeDatabaseRelay> {
  const database = new URL(databaseUrl);
  assert.ok(
    ["postgres:", "postgresql:"].includes(database.protocol) &&
      ["127.0.0.1", "[::1]"].includes(database.hostname) &&
      database.pathname === "/identity_test" &&
      database.search === "" &&
      database.hash === "",
    "The relay can reach only the existing isolated native database",
  );
  const port = database.port === "" ? 5_432 : Number(database.port);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65_535);
  const host = database.hostname === "[::1]" ? "::1" : database.hostname;
  const state: RelayState = {
    forwarding: true,
    closing: false,
    failed: false,
    accepted: 0,
    connected: 0,
    clientBytes: 0,
    serverBytes: 0,
    sockets: new Map(),
    upstreams: new Set(),
  };
  const server = createServer((incoming) => {
    forward(state, incoming, host, port);
  });
  server.on("error", () => {
    state.failed = true;
  });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => (closing ??= stop(server, state));
  try {
    await bounded(
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      }),
    );
    const address = server.address();
    assert.ok(address !== null && typeof address !== "string");
    database.hostname = "127.0.0.1";
    database.port = String(address.port);
    return {
      databaseUrl: database.toString(),
      snapshot: () => {
        assert.ok(!state.failed && !state.closing, "The owned relay remains available");
        return {
          accepted: state.accepted,
          connected: state.connected,
          clientBytes: state.clientBytes,
          serverBytes: state.serverBytes,
          active: state.upstreams.size,
        };
      },
      disconnect: async () => {
        assert.ok(state.forwarding && !state.closing && !state.failed);
        state.forwarding = false;
        await drainSockets(state);
      },
      reconnect: async () => {
        assert.ok(!state.forwarding && !state.closing && !state.failed);
        await drainSockets(state);
        state.forwarding = true;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
