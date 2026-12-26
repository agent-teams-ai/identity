import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { verifyCmsPin } from "./cms-pin.ts";

const evidence = "architecture/get-modular/cms-review-20261226/";
const document = await readFile(evidence + "to-document.txt");
const comparison: unknown = JSON.parse(await readFile(evidence + "comparison.json", "utf8"));
const pin = {
  repository: "agent-teams-ai/get-modular",
  path: "docs/architecture/common-assembly.md",
  anchor: "consumer-module-standard",
  commit: "053f0577e363ffce7dfd0375d5aefe8824ab6ec5",
  digest: "sha256:10ab5f59997da8163b24fdab534d73782ef3bfe0af6365f110f99ad1b8a2de4c",
};

await test("the CMS gate accepts the reviewed complete document", () => {
  verifyCmsPin(pin, document, comparison);
});

await test("the CMS gate rejects drifted pins and retained evidence", () => {
  assert.throws(() => {
    verifyCmsPin({ ...pin, commit: "0".repeat(40) }, document, comparison);
  });
  assert.throws(() => {
    verifyCmsPin({ ...pin, digest: "sha256:" + "0".repeat(64) }, document, comparison);
  });
  assert.throws(() => {
    verifyCmsPin({ ...pin, anchor: "another-standard" }, document, comparison);
  });
  assert.throws(() => {
    verifyCmsPin(pin, Buffer.concat([document, Buffer.from("drift")]), comparison);
  });
  assert.throws(() => {
    verifyCmsPin(pin, document, {});
  });
});
