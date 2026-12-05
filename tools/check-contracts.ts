import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { compareGeneratedSdkDirectories } from "@agent-teams/engineering-foundation/sdk-generation";
import { filesBelow } from "./build-evidence.ts";
import {
  contractRoot as contracts,
  generatedArtifactPaths as generated,
  generateContractFiles,
  runContractCommand as run,
  verifyContractTools,
} from "./contract-generation.ts";

const generatedRoots = ["src/features/protocol/contracts/gen", "gen/go"];
// These exact handwritten Go files remain owned by the native module and vector tests.
const nativeSupportPaths = [
  "gen/go/go.mod",
  "gen/go/go.sum",
  "gen/go/identity/v1/identity_vectors_test.go",
  "gen/go/testdata/status-v1.json",
  "gen/go/testdata/closure-receipt-v1.json",
  "gen/go/testdata/account-lifecycle-v1.json",
];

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

const stageGenerated = async (sourceRoot: string, destinationRoot: string): Promise<void> => {
  for (const path of generatedRoots) {
    const destination = join(destinationRoot, path);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(sourceRoot, path), destination, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
  for (const path of nativeSupportPaths) {
    await rm(join(destinationRoot, path), { force: true });
  }
};

const checkCommittedInventoryControl = async (
  expectedRoot: string,
  temporary: string,
): Promise<void> => {
  const sourceRoot = join(temporary, "unexpected-committed-source");
  await cp(expectedRoot, sourceRoot, { recursive: true });
  await cp(join(contracts, "gen/go"), join(sourceRoot, "gen/go"), { recursive: true });
  const unexpectedPaths = [
    "src/features/protocol/contracts/gen/identity/v1/unexpected_sdk_output.ts",
    "gen/go/identity/v1/unexpected_sdk_output.go",
  ].toSorted();
  for (const path of unexpectedPaths) {
    await writeFile(join(sourceRoot, path), "unexpected generated output\n");
  }
  const stagedRoot = join(temporary, "unexpected-committed");
  await stageGenerated(sourceRoot, stagedRoot);
  const drift = await compareGeneratedSdkDirectories({
    expectedRoot: stagedRoot,
    regeneratedRoot: expectedRoot,
  });
  assert.deepEqual(drift.missingPaths, unexpectedPaths);
  assert.deepEqual(drift.changedPaths, []);
  assert.deepEqual(drift.unexpectedPaths, []);
};

const checkSharedComparatorControls = async (
  expectedRoot: string,
  temporary: string,
): Promise<void> => {
  assert.ok(generated.length > 0, "Identity must expose generated TS/Go artifacts");

  const changedRoot = join(temporary, "changed");
  await cp(expectedRoot, changedRoot, { recursive: true });
  const changedPath = generated[0];
  if (changedPath === undefined) {
    throw new Error("Identity generated artifact inventory is empty.");
  }
  const changedFile = join(changedRoot, changedPath);
  await writeFile(changedFile, Buffer.concat([await readFile(changedFile), Buffer.from("\n")]));
  const changed = await compareGeneratedSdkDirectories({
    expectedRoot,
    regeneratedRoot: changedRoot,
  });
  assert.deepEqual(changed.changedPaths, [changedPath]);
  assert.deepEqual(changed.missingPaths, []);
  assert.deepEqual(changed.unexpectedPaths, []);

  const missingRoot = join(temporary, "missing");
  await cp(expectedRoot, missingRoot, { recursive: true });
  await rm(join(missingRoot, changedPath));
  const missing = await compareGeneratedSdkDirectories({
    expectedRoot,
    regeneratedRoot: missingRoot,
  });
  assert.deepEqual(missing.missingPaths, [changedPath]);
  assert.deepEqual(missing.changedPaths, []);
  assert.deepEqual(missing.unexpectedPaths, []);

  const unexpectedRoot = join(temporary, "unexpected");
  await cp(expectedRoot, unexpectedRoot, { recursive: true });
  await writeFile(join(unexpectedRoot, "unexpected-sdk-output.ts"), "export {};\n");
  const unexpected = await compareGeneratedSdkDirectories({
    expectedRoot,
    regeneratedRoot: unexpectedRoot,
  });
  assert.deepEqual(unexpected.unexpectedPaths, ["unexpected-sdk-output.ts"]);
  assert.deepEqual(unexpected.missingPaths, []);
  assert.deepEqual(unexpected.changedPaths, []);
  await checkCommittedInventoryControl(expectedRoot, temporary);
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

  const expectedRoot = join(temporary, "expected");
  const regeneratedRoot = join(temporary, "regenerated");
  await stageGenerated(contracts, expectedRoot);
  await stageGenerated(temporary, regeneratedRoot);
  const drift = await compareGeneratedSdkDirectories({ expectedRoot, regeneratedRoot });
  assert.deepEqual(drift.missingPaths, [], "Shared SDK observer found missing generated files");
  assert.deepEqual(
    drift.unexpectedPaths,
    [],
    "Shared SDK observer found unexpected generated files",
  );
  assert.deepEqual(drift.changedPaths, [], "Shared SDK observer found changed generated files");
  assert.equal(
    drift.generationDrift.expectedGeneratedOutputDigest,
    drift.generationDrift.observedGeneratedOutputDigest,
    "Shared SDK observer generated-output SHA-256 digests differ",
  );
  await checkSharedComparatorControls(expectedRoot, temporary);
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
