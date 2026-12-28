import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { verifyCmsPin } from "./cms-pin.ts";

const evidence = "architecture/get-modular/cms-review-public-09-a891/";
const document = await readFile(evidence + "to-document.txt");
const comparison: unknown = JSON.parse(await readFile(evidence + "comparison.json", "utf8"));
const pin = {
  repository: "agent-teams-ai/get-modular",
  path: "docs/architecture/common-assembly.md",
  anchor: "consumer-module-standard",
  commit: "a89136533ee2fbb3072dcb116efcf25f920ebe2e",
  digest: "sha256:2fd49347b46b6b32c57cf3c04021c66116bbfd21311ef7491e38601918920317",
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
