import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { fromBinary, fromJson, fromJsonString, toBinary, toJson } from "@bufbuild/protobuf";
import {
  AccountEligibility,
  AccountLifecycleEventKind,
  AccountLifecycleEventSchema,
  AccountStatusEvidenceSchema,
  ClosureReceiptOutcome,
  ReportClosureRequestSchema,
  ReportClosureResponseSchema,
} from "../../../src/features/protocol/contracts/gen/identity/v1/identity_pb.js";

await test("identity v1 wire preserves 64-bit revisions and timestamp precision", async () => {
  const fixture = await readFile(
    resolve(process.cwd(), "packages/contracts/gen/go/testdata/status-v1.json"),
    "utf8",
  );
  const value = fromJsonString(AccountStatusEvidenceSchema, fixture);
  assert.equal(value.accountRevision, 9_007_199_254_740_997n);
  assert.equal(value.securityEpoch, 9_007_199_254_740_993n);
  assert.equal(value.attachmentGeneration, 9_007_199_254_740_995n);
  assert.equal(value.authenticationCutoff?.nanos, 123_456_789);
  const decoded = fromBinary(
    AccountStatusEvidenceSchema,
    toBinary(AccountStatusEvidenceSchema, value),
  );
  assert.deepEqual(decoded, value);
  const rendered = toJson(AccountStatusEvidenceSchema, decoded);
  assert.ok(rendered !== null && typeof rendered === "object" && !Array.isArray(rendered));
  assert.equal(rendered["securityEpoch"], "9007199254740993");
});

await test("identity v1 unknown and absent evidence remains non-authoritative", () => {
  const unknown = fromJson(AccountStatusEvidenceSchema, { eligibility: 99 });
  assert.equal(unknown.eligibility, 99);
  assert.notEqual(unknown.eligibility, AccountEligibility.ACTIVE);
  const absent = fromJson(AccountStatusEvidenceSchema, {});
  assert.equal(absent.eligibility, AccountEligibility.UNSPECIFIED);
  assert.equal(absent.observedAt, undefined);
  assert.equal(absent.validUntil, undefined);
});

await test("identity v1 closure receipt preserves exact generations and unknown outcomes", async () => {
  const fixture = await readFile(
    resolve(process.cwd(), "packages/contracts/gen/go/testdata/closure-receipt-v1.json"),
    "utf8",
  );
  const value = fromJsonString(ReportClosureRequestSchema, fixture);
  const reference = value.participant;
  assert.ok(reference !== undefined && reference.account !== undefined);
  assert.equal(reference.account.accountId, "019acf27-a591-7000-8000-000000000001");
  assert.equal(reference.account.authorityIncarnation, "fixture-authority-v1");
  assert.equal(reference.closureRevision, 9_007_199_254_740_997n);
  assert.equal(reference.participantGeneration, 9_007_199_254_740_995n);
  assert.equal(reference.manifestVersion, 1);
  assert.equal(value.outcome, ClosureReceiptOutcome.REPAIR_REQUIRED);
  const decoded = fromBinary(
    ReportClosureRequestSchema,
    toBinary(ReportClosureRequestSchema, value),
  );
  assert.deepEqual(decoded, value);
  const rendered = toJson(ReportClosureRequestSchema, decoded);
  assert.ok(rendered !== null && typeof rendered === "object" && !Array.isArray(rendered));
  const participant = rendered["participant"];
  assert.ok(participant !== null && typeof participant === "object" && !Array.isArray(participant));
  assert.equal(participant["closureRevision"], "9007199254740997");
  assert.equal(participant["participantGeneration"], "9007199254740995");
  assert.equal(fromJson(ReportClosureRequestSchema, { outcome: 99 }).outcome, 99);
  const absent = fromJson(ReportClosureRequestSchema, {});
  assert.equal(absent.participant, undefined);
  assert.equal(absent.outcome, ClosureReceiptOutcome.UNSPECIFIED);
  assert.equal(fromJson(ReportClosureResponseSchema, {}).accepted, false);
});

await test("identity v1 lifecycle envelope preserves recipient scope and noncontiguous 64-bit counters", async () => {
  const fixture = await readFile(
    resolve(process.cwd(), "packages/contracts/gen/go/testdata/account-lifecycle-v1.json"),
    "utf8",
  );
  const value = fromJsonString(AccountLifecycleEventSchema, fixture);
  assert.equal(value.contractName, "identity.account.lifecycle");
  assert.equal(value.contractVersion, 1);
  assert.equal(value.eventId, "019acf27-a591-7000-8000-000000000002");
  assert.equal(value.account?.accountId, "019acf27-a591-7000-8000-000000000001");
  assert.equal(value.account.authorityIncarnation, "fixture-authority-v1");
  assert.equal(value.consumerId, "gettok");
  assert.equal(value.kind, AccountLifecycleEventKind.ELIGIBILITY_CHANGED);
  assert.equal(value.accountRevision, 9_007_199_254_740_997n);
  assert.equal(value.securityEpoch, 9_007_199_254_740_993n);
  assert.equal(value.attachmentGeneration, 9_007_199_254_740_995n);
  assert.equal(value.occurredAt?.nanos, 123_000_000);
  const decoded = fromBinary(
    AccountLifecycleEventSchema,
    toBinary(AccountLifecycleEventSchema, value),
  );
  assert.deepEqual(decoded, value);
  const rendered = toJson(AccountLifecycleEventSchema, decoded);
  assert.ok(rendered !== null && typeof rendered === "object" && !Array.isArray(rendered));
  assert.equal(rendered["accountRevision"], "9007199254740997");
  assert.equal(rendered["securityEpoch"], "9007199254740993");
  assert.equal(rendered["attachmentGeneration"], "9007199254740995");
  assert.equal(fromJson(AccountLifecycleEventSchema, { kind: 99 }).kind, 99);
  const absent = fromJson(AccountLifecycleEventSchema, {});
  assert.equal(absent.kind, AccountLifecycleEventKind.UNSPECIFIED);
  assert.equal(absent.account, undefined);
  assert.equal(absent.occurredAt, undefined);
  assert.equal(absent.contractVersion, 0);
});
