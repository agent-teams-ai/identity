import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// A separate native Node test process gives ESM mocking its required startup
// flag without changing the production loader or the ordinary test runner.
await test("owning module adapters retain scope cancellation and cleanup diagnostics", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--experimental-test-module-mocks",
      "--test",
      "--test-timeout=10000",
      "--test-reporter=tap",
      fileURLToPath(new URL("./composition.fixture.js", import.meta.url)),
    ],
    {
      // This includes cold package loading from an external checkout; individual
      // cases retain the separate ten-second native runner deadline above.
      timeout: 180_000,
      encoding: "utf8",
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    },
  );
  assert.match(output, /# tests [1-9][0-9]*/u);
});
