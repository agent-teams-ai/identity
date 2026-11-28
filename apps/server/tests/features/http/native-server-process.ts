import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { resolve as resolvePath } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

interface Exit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

export interface NativeServerProcess {
  readonly pid: number;
  readonly address: string;
  readonly assertRunning: () => void;
  readonly stop: () => Promise<void>;
}

function groupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH") {
      return false;
    }
    throw new Error("Native Identity process group cannot be observed", { cause: error });
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH") {
      return false;
    }
    throw new Error("Native Identity process group cannot be signalled", { cause: error });
  }
}

async function drain(pid: number, closed: () => boolean, timeout: number): Promise<boolean> {
  const deadline = performance.now() + timeout;
  while (!closed() || groupExists(pid)) {
    if (performance.now() >= deadline) {
      return false;
    }
    await delay(25);
  }
  return true;
}

async function stopOwned(
  child: ChildProcess,
  pid: number,
  completion: Promise<Exit>,
  closed: () => boolean,
): Promise<void> {
  const requested =
    child.exitCode === null && child.signalCode === null && signalGroup(pid, "SIGTERM");
  if (!(await drain(pid, closed, 10_000))) {
    signalGroup(pid, "SIGKILL");
    await drain(pid, closed, 5_000);
    throw new Error("Native Identity required forced termination");
  }
  assert.ok(requested, "Native Identity exited before its owned shutdown");
  assert.deepEqual(await completion, { code: 0, signal: null }, "Public server cleanup succeeds");
}

/** Owns only this TEST server's process group; executes the built public CLI. */
export async function startNativeServer(
  environment: Readonly<NodeJS.ProcessEnv>,
  signal: AbortSignal,
): Promise<NativeServerProcess> {
  signal.throwIfAborted();
  const child = spawn(process.execPath, [resolvePath("apps/server/dist/main.js")], {
    env: { ...process.env, ...environment },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ready = Promise.withResolvers<string>();
  const interrupted = (): void => {
    ready.reject(new Error("Native Identity startup interrupted"));
  };
  signal.addEventListener("abort", interrupted, { once: true });
  let closed = false;
  let invalidOutput = false;
  const completion = new Promise<Exit>((resolve) => {
    child.once("error", () => {
      ready.reject(new Error("Native Identity failed to launch"));
    });
    child.once("close", (code, exitSignal) => {
      closed = true;
      resolve({ code, signal: exitSignal });
      ready.reject(new Error("Native Identity exited before readiness"));
    });
  });
  let bytes = 0;
  let pending = "";
  child.stdout.on("data", (chunk: unknown) => {
    if (!Buffer.isBuffer(chunk) || (bytes += chunk.length) > 65_536) {
      invalidOutput = true;
      ready.reject(new Error("Native Identity output exceeded its TEST bound"));
      return;
    }
    pending += chunk.toString("utf8");
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      if (
        typeof value === "object" &&
        value !== null &&
        "event" in value &&
        value.event === "identity.listening" &&
        "address" in value &&
        typeof value.address === "string" &&
        /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value.address)
      ) {
        ready.resolve(value.address);
      }
    }
  });
  // Actual server diagnostics stay private; no token or provider response is emitted.
  child.stderr.on("data", (chunk: unknown) => {
    if (!Buffer.isBuffer(chunk) || (bytes += chunk.length) > 65_536) {
      invalidOutput = true;
      ready.reject(new Error("Native Identity diagnostics exceeded their TEST bound"));
    }
  });
  const pid = child.pid;
  if (pid === undefined) {
    await Promise.allSettled([ready.promise, completion]);
    signal.removeEventListener("abort", interrupted);
    throw new Error("Native Identity has no owned process");
  }
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> =>
    (stopping ??= (async () => {
      await stopOwned(child, pid, completion, () => closed);
      assert.ok(!invalidOutput, "Native Identity diagnostics remained bounded through cleanup");
    })());
  try {
    const address = await Promise.race([
      ready.promise,
      delay(15_000, undefined, { ref: false }).then(() => {
        throw new Error("Native Identity readiness expired");
      }),
    ]);
    const assertRunning = (): void => {
      assert.ok(
        !invalidOutput && !closed && child.exitCode === null && child.signalCode === null,
        "Owned Identity process remains alive with bounded diagnostics",
      );
    };
    const response = await fetch(`${address}/health/ready`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      redirect: "error",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ready: true });
    assertRunning();
    return { pid, address, assertRunning, stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    signal.removeEventListener("abort", interrupted);
  }
}
