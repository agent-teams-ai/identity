import assert from "node:assert/strict";
import { createHash } from "node:crypto";

function object(value: unknown): Record<string, unknown> {
  assert.ok(typeof value === "object" && value !== null && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

/** Authenticate the selected document against the retained exact-Git comparison. */
export function verifyCmsPin(pin: unknown, document: Uint8Array, comparison: unknown): void {
  const selected = object(pin);
  const evidence = object(comparison);
  const target = object(evidence.to);
  assert.equal(selected.repository, "agent-teams-ai/get-modular");
  assert.equal(selected.path, "docs/architecture/common-assembly.md");
  assert.equal(selected.anchor, "consumer-module-standard");
  assert.equal(evidence.kind, "cms-pin-comparison");
  assert.equal(evidence.repository, selected.repository);
  assert.equal(evidence.path, selected.path);
  assert.equal(evidence.anchor, selected.anchor);
  assert.match(String(selected.commit), /^[a-f0-9]{40}$/u);
  assert.equal(selected.commit, target.commit);
  const digest = createHash("sha256").update(document).digest("hex");
  assert.equal(selected.digest, "sha256:" + digest);
  assert.equal(target.sha256, digest);
}
