import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { compareGeneratedSdkDirectories } from "@agent-teams/engineering-foundation/sdk-generation";
import { filesBelow } from "./build-evidence.ts";
import {
  contractRoot as contracts,
  generatedArtifactPaths as generated,
  generateContractFiles,
  runContractCommand as run,
  verifyContractTools,
} from "./contract-generation.ts";

const inputBytes = async (): Promise<readonly { path: string; content: string }[]> => {
  const paths = [
    join(contracts, "buf.yaml"),
    join(contracts, "buf.gen.yaml"),
    ...(await filesBelow(join(contracts, "proto"))),
    ...(await filesBelow(join(contracts, "src/features/protocol/contracts/gen"))),
    ...(await filesBelow(join(contracts, "gen/go"))),
  ].toSorted();
  return Promise.all(
    paths.map(async (path) => ({ path, content: (await readFile(path)).toString("base64") })),
  );
};

const requireNativeTests = (output: string): void => {
  const required = new Set([
    "TestStatusWireVector",
    "TestUnknownAndAbsentValuesDoNotBecomeActiveEvidence",
    "TestClosureReceiptWireVector",
    "TestClosureReceiptUnknownAndAbsentValuesRemainExplicit",
    "TestLifecycleEventWireVector",
    "TestLifecycleEventUnknownAndAbsentValuesRemainExplicit",
  ]);
  for (const line of output.split("\n")) {
    const event: unknown = JSON.parse(line);
    assert.ok(typeof event === "object" && event !== null, "Invalid native Go test event");
    if (
      "Action" in event &&
      event.Action === "pass" &&
      "Test" in event &&
      typeof event.Test === "string"
    ) {
      required.delete(event.Test);
    }
  }
  assert.equal(required.size, 0, "Mandatory Go protocol vectors did not execute successfully");
};

const checkGenerated = async (temporary: string): Promise<void> => {
  await cp(join(contracts, "proto"), join(temporary, "proto"), {
    recursive: true,
    errorOnExist: true,
  });
  for (const name of ["buf.yaml", "buf.gen.yaml"]) {
    await cp(join(contracts, name), join(temporary, name), { errorOnExist: true });
  }
  await generateContractFiles(temporary);
  const actual = [
    ...(await filesBelow(join(temporary, "src/features/protocol/contracts/gen"))),
    ...(await filesBelow(join(temporary, "gen/go"))),
  ]
    .map((path) => relative(temporary, path).replaceAll("\\", "/"))
    .toSorted();
  assert.deepEqual(actual, generated, "Native generator artifact inventory differs");

  // Foundation owns the shared generated-output observation semantics.
  // Identity still owns Buf, exact generators, source normalization and wire vectors.
  const expectedRoot = join(temporary, "sdk-expected");
  const regeneratedRoot = join(temporary, "sdk-regenerated");
  await mkdir(expectedRoot);
  await mkdir(regeneratedRoot);
  await cp(
    join(contracts, "src/features/protocol/contracts/gen"),
    join(expectedRoot, "typescript"),
    { recursive: true },
  );
  await cp(join(contracts, "gen/go"), join(expectedRoot, "go"), { recursive: true });
  await cp(
    join(temporary, "src/features/protocol/contracts/gen"),
    join(regeneratedRoot, "typescript"),
    { recursive: true },
  );
  await cp(join(temporary, "gen/go"), join(regeneratedRoot, "go"), { recursive: true });

  const drift = await compareGeneratedSdkDirectories({ expectedRoot, regeneratedRoot });
  assert.deepEqual(
    {
      missingPaths: drift.missingPaths,
      unexpectedPaths: drift.unexpectedPaths,
      changedPaths: drift.changedPaths,
    },
    { missingPaths: [], unexpectedPaths: [], changedPaths: [] },
    "Foundation SDK generation observer reported Identity output drift",
  );
  assert.equal(
    drift.generationDrift.expectedGeneratedOutputDigest,
    drift.generationDrift.observedGeneratedOutputDigest,
    "Foundation SDK generation digests differ",
  );

  // Negative controls use the actual Identity output tree, not synthetic fixture strings.
  const generatedTypeScript = join(
    regeneratedRoot,
    "typescript/identity/v1/identity_pb.ts",
  );
  const originalTypeScript = await readFile(generatedTypeScript);
  await writeFile(generatedTypeScript, Buffer.concat([originalTypeScript, Buffer.from("\n// drift\n")]));
  const changed = await compareGeneratedSdkDirectories({ expectedRoot, regeneratedRoot });
  assert.deepEqual(changed.changedPaths, ["typescript/identity/v1/identity_pb.ts"]);
  assert.deepEqual(changed.missingPaths, []);
  assert.deepEqual(changed.unexpectedPaths, []);
  await writeFile(generatedTypeScript, originalTypeScript);

  const generatedGo = join(regeneratedRoot, "go/identity/v1/identity.pb.go");
  const originalGo = await readFile(generatedGo);
  await rm(generatedGo);
  const missing = await compareGeneratedSdkDirectories({ expectedRoot, regeneratedRoot });
  assert.deepEqual(missing.missingPaths, ["go/identity/v1/identity.pb.go"]);
  await writeFile(generatedGo, originalGo);

  const unexpectedGo = join(regeneratedRoot, "go/unexpected.pb.go");
  await writeFile(unexpectedGo, "// unexpected generated file\n");
  const unexpected = await compareGeneratedSdkDirectories({ expectedRoot, regeneratedRoot });
  assert.deepEqual(unexpected.unexpectedPaths, ["go/unexpected.pb.go"]);
};

const before = await inputBytes();
const temporary = await mkdtemp(join(tmpdir(), "identity-contract-check-"));
try {
  await verifyContractTools();
  await run("buf", ["lint"]);
  await run("buf", ["build", "--output", join(temporary, "descriptor.bin")]);
  await checkGenerated(temporary);
  requireNativeTests(
    await run(
      "go",
      ["test", "-count=1", "-json", "-mod=readonly", "./..."],
      join(contracts, "gen/go"),
    ),
  );
  assert.deepEqual(
    await inputBytes(),
    before,
    "Contract sources changed during the read-only check",
  );
  process.stdout.write(
    "Identity contracts: native schema, deterministic bindings and required Go vectors passed.\n",
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
