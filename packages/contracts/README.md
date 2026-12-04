# @agent-teams/identity-contracts

This package implements the versioned transport boundary defined by
[`identity.proto`](https://github.com/agent-teams-ai/identity/blob/main/packages/contracts/proto/identity/v1/identity.proto). It exposes versioned protocol contracts and pure consumer evidence guards. It does not claim that the complete account lifecycle or stronger authentication profile is deployed or production-qualified. The [consumer handoff](https://github.com/agent-teams-ai/identity/blob/main/docs/contracts/identity-v1-test-candidate.md)
defines the required interpretation of these messages.

The schema owns wire messages. Domain and application modules do not import
generated DTOs; inbound and outbound adapters translate at their boundaries.

## Reproduction

The workspace pins Buf 1.75.0, protoc-gen-es / protobuf 2.17.0 and Connect 2.3.0.
Native Go bindings use Go 1.27.4, protoc-gen-go 1.36.12 and
protoc-gen-connect-go 1.21.1. Install those exact generator versions in a
task-owned tool directory, put that directory and the workspace binaries on
`PATH`, then run `pnpm contracts:generate` from the repository root.
The native generator owns output formatting. The one declared normalization
removes exactly its file-wide `eslint-disable` banner after the two pinned
generated header lines, because Foundation forbids that suppression. Header
or occurrence drift fails for review; no other source bytes are rewritten.

Generated TypeScript lives under
`src/features/protocol/contracts/gen`; native Go lives under `gen/go` with
module path `github.com/agent-teams-ai/identity/packages/contracts/gen/go`.
Only curated TypeScript symbols are exported from the package root.

`pnpm contracts:check` checks Buf, deterministic generation with the same
declared normalization and native Go
vectors without changing tracked files. The shared JSON vector exercises
64-bit revisions above JavaScript's safe integer range and nanosecond
timestamps in both languages. Unknown enum values and absent timestamps must
remain non-authoritative, never silently become ACTIVE or infinite validity.

## Hosted contract candidate generation

Pull requests that change contract inputs and pushes to the dedicated
`qualification/identity-contract-candidate-20261128` branch run the
[candidate workflow](https://github.com/agent-teams-ai/identity/blob/main/.github/workflows/identity-contract-candidate.yml)
on their exact source HEAD with the same pinned generators. The dedicated branch
allows generation before publishing a coherent PR checkpoint. Its
`identity-contract-candidate-<head>` artifact contains the three declared
TypeScript/Go bindings, the compiled descriptor, the source-input manifest,
the exact `pnpm pack` tarball, the pack file list and a package-candidate
manifest. The latter binds the source revision and package-tree SHA to the
archive byte count and SHA-512 integrity. Before using the bytes, verify the
manifest's revision against the intended checkout, its input digests against
that checkout, its generated-artifact digests against the extracted files and
the tarball's SHA-512 against the package-candidate manifest. The workflow also
installs that tarball into an isolated npm consumer with lifecycle scripts
disabled and smoke-tests the public ESM exports. Review and commit generated
bindings; this candidate artifact is not a registry publication or a supported
release. An expanded proto input inventory or a Buf dependency lock requires
an explicit update to the workflow's digest inventory before it can generate
candidates.

This job produces reviewable generated candidates. The existing `pnpm contracts:check`
remains read-only and compares committed bindings with an isolated fresh
generation; the required complete CI route still qualifies the committed result.
Candidate generation success does not establish parity or native vector success.

An external Go workspace may join a local consumer and this candidate during
development. Do not commit a local `replace` as a purported published SDK.
Before a consumer adopts the artifact, record its real source commit, schema
digest and compatibility evidence. A later release must provide the normal
immutable version and provenance rather than pretending this local candidate
is already published.

## Pure TypeScript consumer status guard

The `pinConsumerSession` and `observeConsumerStatus` helpers consume the
existing versioned protobuf DTOs without provider credentials, network calls,
transport, database or mutable global clocks. An authenticated **human**
`ResolveSelf` response establishes immutable account identity, consumer,
security epoch, attachment generation, admission policy and original
human-proof deadline. A separately authenticated workload status observation
may renew **status freshness only**, never that original human proof.
The supported ordinary policy version is `1`; unknown versions are refused.

The caller must capture first-attempt request-start and response-received values
from the **same monotonic clock**. Before the first `ResolveSelf` request, retain
one `ConsumerResolutionOrigin` with its logical operation and idempotency key.
Pass that same original timing to `pinConsumerSession` on every retry: the
producer deliberately replays its original receipt, including `observedAt`
and deadlines. A retry start cannot replace `firstAttemptStartedMonotonicMs`.
If that origin is lost, pass `undefined` and refuse the result; an origin from
another clock instance also refuses. Do not reconstruct timing from response
arrival or reuse the receipt after process restart.

This origin is trusted, caller-owned transport metadata, never request input
from an end user. The pure DTO helper cannot detect a caller relabeling an old
receipt with an invented origin, or authenticate a response's relationship to
its request. The owning transport must preserve that relationship and the
original timing for the same idempotency key. Losing them requires a new
explicit resolution with a fresh key, subject to ordinary producer admission;
it does not authorize reusing the old receipt under a new clock origin.

The helper spends transport time and a configured
clock uncertainty inside the source's exact validity window, bounds status
leases to at most 60 seconds, anchors **all future evidence deadlines** to
the original human request/observed timestamp rather than reminting a cached
response's lifetime, and requires a fresh clock instance ID after process
restart or handoff. It rejects unknown/foreign/expired evidence,
contradictory equal revisions, lost revocation, changed attachment generation,
and any attempt to issue the unqualified independent-continuity profile.
A denial must invalidate the calling product's session/use authorization;
discarding the exception and reusing stale cached authority is forbidden.
Both the initial and renewed status deadline are capped at the immutable human
proof deadline, including when the proof is shorter than the status lease.
Each renewal is also capped by that status request's start plus the source
validity duration, less clock uncertainty.

The helper is intentionally a pure typed guard, not a credential validator.
The owning BFF/worker must authenticate the actual response channel, persist
its local revocation high-water mark and closed-owner fences, apply local
roles/SCM permissions, coordinate concurrent refresh and handle provider
logout/unknown external effects. No helper call upgrades product access.
Consumer integration and publication provenance remain separate qualification
gates. Consumers must use an exact released version with lockfile integrity;
a local candidate or moving source reference is not a release.

## Ordinary lifecycle envelope

`AccountLifecycleEvent` version 1 carries the immutable event ID, exact account
and authority incarnation, recipient, kind, occurrence time and three lossless
64-bit counters. Account revisions need not be contiguous for one recipient.
An event has no human admission, status-validity window, outbox claim, broker
sequence or acknowledgement token. The recipient authenticates its configured
transport, records its durable floor, then reconciles current evidence through
the separately authorized status RPC.

The shared `account-lifecycle-v1.json` vector is authored alongside both native
language tests. Existing pinned generators still own only the three declared
bindings. Unknown/default fields remain explicit in wire tests; a consumer must
reject unsupported envelope contracts before changing its state. The
[ordinary delivery runbook](https://github.com/agent-teams-ai/identity/blob/main/docs/operations/lifecycle-delivery.md) states
the static ownership and qualification limits.
