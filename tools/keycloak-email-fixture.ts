import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { Socket } from "node:net";

/** One bounded message from the disposable Keycloak realm; no relay or credentials. */
export async function startKeycloakEmailFixture(recipient: string) {
  assert.match(recipient, /^[a-z0-9-]+@example\.test$/u);
  const sockets = new Set<Socket>();
  let message: string | undefined;
  let receiving: Socket | undefined;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
      if (receiving === socket) {
        receiving = undefined;
      }
    });
    socket.on("error", () => {
      socket.destroy();
    });
    if (sockets.size > 4) {
      socket.destroy();
      return;
    }
    socket.setTimeout(10_000, () => {
      socket.destroy();
    });
    socket.setEncoding("utf8");
    socket.write("220 identity-test ESMTP\r\n");
    let buffer = "";
    let bytes = 0;
    let sender = false;
    let destination = false;
    let data = false;
    const lines: string[] = [];
    socket.on("data", (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 65_536) {
        socket.destroy();
        return;
      }
      buffer += chunk;
      let end = buffer.indexOf("\r\n");
      while (end !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data) {
          if (line === ".") {
            message = lines.join("\r\n");
            receiving = undefined;
            data = false;
            sender = false;
            destination = false;
            socket.write("250 Message accepted\r\n");
          } else {
            lines.push(line.startsWith("..") ? line.slice(1) : line);
          }
        } else if (/^(?:EHLO|HELO) /iu.test(line) || line === "NOOP") {
          socket.write("250 identity-test\r\n");
        } else if (line === "MAIL FROM:<identity-test@example.test>") {
          sender = true;
          destination = false;
          socket.write("250 Sender accepted\r\n");
        } else if (line === "RCPT TO:<" + recipient + ">" && sender && !destination) {
          destination = true;
          socket.write("250 Recipient accepted\r\n");
        } else if (
          line === "DATA" &&
          sender &&
          destination &&
          message === undefined &&
          receiving === undefined
        ) {
          receiving = socket;
          data = true;
          lines.length = 0;
          socket.write("354 End with a single dot\r\n");
        } else if (line === "RSET") {
          sender = false;
          destination = false;
          lines.length = 0;
          socket.write("250 Reset\r\n");
        } else if (line === "QUIT") {
          socket.end("221 Closing\r\n");
          return;
        } else {
          socket.write("550 Outside the single-message TEST envelope\r\n");
        }
        end = buffer.indexOf("\r\n");
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  let closed = false;
  return {
    port: address.port,
    message: (): string => {
      assert.ok(message !== undefined, "Keycloak delivered one verification message");
      return message;
    },
    close: async (): Promise<void> => {
      if (closed) {
        return;
      }
      closed = true;
      message = undefined;
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      });
    },
  };
}

/** Read only the pinned Keycloak plain-text MIME part, never an HTML link or a remote URL. */
export function keycloakVerificationLink(message: string, issuer: URL): URL {
  const parts = message.split(/\r\n--[^\r\n]+(?:\r\n|$)/u).filter((part) => {
    const headers = part.split("\r\n\r\n")[0] ?? "";
    return /^Content-Type: text\/plain(?:;|\r?$)/imu.test(headers);
  });
  assert.equal(parts.length, 1, "Keycloak mail has one plain-text part");
  const part = parts[0] ?? "";
  const separator = part.indexOf("\r\n\r\n");
  assert.ok(separator !== -1, "The plain-text mail part has a body");
  const headers = part.slice(0, separator);
  const body = part.slice(separator + 4);
  const encoding = headers.match(/^Content-Transfer-Encoding: ([^\r\n]+)/imu)?.[1]?.toLowerCase();
  assert.ok(
    encoding === undefined || ["7bit", "8bit", "quoted-printable", "base64"].includes(encoding),
    "Keycloak mail uses a supported text transfer encoding",
  );
  const decoded =
    encoding === "quoted-printable"
      ? body
          .replaceAll(/=\r\n/gu, "")
          .replaceAll(/=([0-9a-f]{2})/giu, (_match, hex: string) =>
            String.fromCharCode(Number.parseInt(hex, 16)),
          )
      : encoding === "base64"
        ? Buffer.from(body, "base64").toString("utf8")
        : body;
  const links = [...decoded.matchAll(/https?:\/\/[^\s<>"']+/gu)];
  assert.equal(links.length, 1, "Keycloak mail contains one verification link");
  let link: URL;
  try {
    link = new URL(links[0]?.[0] ?? "");
  } catch {
    throw new Error("Keycloak mail verification link is malformed");
  }
  assert.ok(
    link.origin === issuer.origin &&
      link.pathname === issuer.pathname + "/login-actions/action-token" &&
      link.username + link.password + link.hash === "" &&
      link.searchParams.get("client_id") === "gettok-test-bff",
    "Keycloak verification link must target the exact TEST issuer and client",
  );
  assert.ok(
    (link.searchParams.get("key") ?? "").length > 0 &&
      (link.searchParams.get("tab_id") ?? "").length > 0,
    "Keycloak verification link must bind an action and browser tab",
  );
  return link;
}
