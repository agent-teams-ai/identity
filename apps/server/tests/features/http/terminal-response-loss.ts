import assert from "node:assert/strict";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";

const reportPath = "/identity.v1.IdentityClosureService/ReportClosure";

async function body(message: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const raw of message) {
    const chunk: unknown = raw;
    assert.ok(Buffer.isBuffer(chunk), "HTTP body remains binary");
    bytes += chunk.length;
    assert.ok(bytes <= 8_192, "Terminal fixture HTTP body is bounded");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function committedResponse(
  upstream: URL,
  incoming: IncomingMessage,
  original: Buffer,
  own: (socket: Socket) => void,
): Promise<void> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const forwarded = request(
      new URL(reportPath, upstream),
      {
        method: "POST",
        headers: { ...incoming.headers, host: upstream.host, connection: "close" },
        agent: false,
        signal: AbortSignal.timeout(4_500),
      },
      resolve,
    );
    forwarded.once("socket", own);
    forwarded.once("error", () => {
      reject(new Error("Native terminal upstream failed"));
    });
    forwarded.end(original);
  });
  try {
    assert.equal(response.statusCode, 200, "Real authority completed the terminal report");
    const decoded: unknown = JSON.parse((await body(response)).toString("utf8"));
    assert.deepEqual(decoded, { accepted: true }, "Real Connect response accepted this report");
  } finally {
    response.destroy();
  }
}

/** Drops exactly one actual committed response, never fabricates an authority response. */
export async function loseCommittedTerminalResponse(
  upstreamAddress: string,
  verifyCommitted: () => Promise<void>,
) {
  const upstream = new URL(upstreamAddress);
  assert.ok(
    upstream.protocol === "http:" &&
      upstream.hostname === "127.0.0.1" &&
      upstream.pathname === "/" &&
      upstream.search === "" &&
      upstream.hash === "",
  );
  const completed = Promise.withResolvers<void>();
  const sockets = new Map<Socket, Promise<void>>();
  const own = (socket: Socket): void => {
    sockets.set(
      socket,
      new Promise<void>((resolve) => {
        socket.once("close", resolve);
      }),
    );
  };
  let requests = 0;
  let failed = false;
  let flight: Promise<void> | undefined;
  const lose = async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    requests += 1;
    assert.equal(requests, 1, "Only one terminal request crosses this fault boundary");
    assert.equal(incoming.method, "POST");
    assert.equal(incoming.url, reportPath);
    assert.equal(incoming.headers["content-type"], "application/json");
    assert.equal(incoming.headers["connect-protocol-version"], "1");
    assert.ok(typeof incoming.headers.authorization === "string");
    const original = await body(incoming);
    await committedResponse(upstream, incoming, original, own);
    await verifyCommitted();
    assert.ok(
      !outgoing.headersSent && !outgoing.destroyed && !incoming.socket.destroyed,
      "No response escaped before durable acceptance was observed",
    );
    const drained = new Promise<void>((resolve) => {
      incoming.socket.once("close", resolve);
    });
    incoming.socket.destroy();
    await drained;
    completed.resolve();
  };
  const server = createServer((incoming, outgoing) => {
    if (flight !== undefined) {
      failed = true;
      outgoing.destroy();
      completed.reject(new Error("Native terminal fault accepted an extra request"));
      return;
    }
    flight = lose(incoming, outgoing).catch(() => {
      failed = true;
      outgoing.destroy();
      completed.reject(new Error("Native terminal loss barrier failed before its witness"));
    });
  });
  server.on("connection", own);
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  server.setTimeout(5_000, (socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= (async () => {
      const stopped = new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      });
      for (const socket of sockets.keys()) {
        socket.destroy();
      }
      await stopped;
      await flight;
      // The upstream socket is owned too, including a connection acquired while
      // the failed downstream request was finishing its bounded handler.
      for (const socket of sockets.keys()) {
        socket.destroy();
      }
      await Promise.all(sockets.values());
      assert.ok(
        [...sockets.keys()].every((socket) => socket.destroyed),
        "Fault boundary physically releases both upstream and downstream sockets",
      );
      assert.ok(!failed && requests === 1, "Transport loss has one successful causal witness");
    })());
  return { address: `http://127.0.0.1:${address.port}`, completed: completed.promise, close };
}
