# Get Modular resource preflight readiness

## Public 0.9 isolated qualification

The isolated adoption patch starts at Identity main
`5fecc5b952136bb7d5860101a5c35e51f2fe722b`. It selects public Assembly/Core
0.9.0, Resources 0.3.0 and development-only Conformance 0.7.0 through the native
catalog, with strict peer dependencies and the ordinary npm registry. The isolated
public installation and focused checks passed after the release owner's exact
public-version signal. Final release evidence also confirms all stable tags;
archived TEST results are retained separately and are not the public proof.
No production activation, hosted CI or external alert change is authorized.

The current CMS pin is `a89136533ee2fbb3072dcb116efcf25f920ebe2e`, complete
SHA-256 `2fd49347b46b6b32c57cf3c04021c66116bbfd21311ef7491e38601918920317`.
The canonical [comparison](../../architecture/get-modular/cms-review-public-09-a891/comparison.json)
retains exact Git objects from the previously adopted `053f057` revision.
Its generated `review: pending` is preserved; this section records applicability.
Accepted ADR-0001 and historical evidence remain unchanged.

ADR-0047 now requires the declared owning adapter's synchronous scope validator
through groups and preparation, rejects prewrapped factories, and validates all
owning contexts before any factory runs. Initial cancellation takes precedence.
Resources reauthenticates at acquisition; a preflight is not an ownership lease.
Identity already uses raw factories with the third `scoped` argument and passes
the Host's construction signal and authentic `scope.resources`. No additional
production wiring or validator is needed. The existing JavaScript missing-scope
guard remains, including its earlier stable error for delivery callers.

Rejecting runtime probes cover missing, malformed, whole-controller, different
physical same-version and closed scopes, zero earlier pure-factory calls,
`assembly.run.invalid-context`, the owning implementation ID and empty `created`.
Compile-only probes preserve the required Resources witness through the real
Account group and Identity root. Native Account and HTTP controls separately
exercise actual cleanup, retry, unchanged HTTP labels and borrowed pool custody.
The different physical copy uses byte-identical installed public Resources code;
it does not introduce another production lifetime owner.

The selected model stays Promise plus Resources. This static Host does not need
Layer, typed Effect failure or structured fiber interruption at this seam; adding
native `@get-modular/effect` would change execution and finalization contracts.
The existing shared Assembly/Resources mechanism owns validation and cleanup;
no consumer-local kernel, shim or speculative abstraction is added.

The Account debt-label migration below already landed in the 0.8-compatible
wiring at `757a7df5d17c10d9ca229a73f2f84ad7388d1994`; upgrading to 0.9 does
not rename it again. Source audit found the generic `identity.cleanup-incomplete`
logger, with no in-repository label-specific reader. External suppression and
historical-log configuration remain unavailable. The deployment owner must
record the preactivation review and dual-read old/new labels described below.
This qualification cannot certify those external systems or production rollout.

## Executed public package controls

The isolated Linux execution used Node 26.11.1 and pnpm 11.20.0. Ordinary and
frozen installations passed with strict peers, no overrides and the public npm
registry. All four selected lock integrities equal the official published
Get Modular source `f9b4a0e679505540c019cfe4a518c3af19698269`, release run
52073825903. Assembly depends on exact Core 0.9.0; Account and HTTP resolve the
same physical Resources 0.3.0. The lock contains only these four GM versions.

The initial clean native build passed. Moving the external installed-copy
qualification into `tools/get-modular-public-preflight.test.ts` then required
only the native test-project compilation; the production implementation did
not change. Its static imports use the actual Account implementation. The
tooling root explicitly declares its existing Assembly, Resources and pg
fixture dependencies as development-only catalog entries. The required Node
test roster and test compiler register the control; the existing strict quality
program and typed lint cover it. No source root, dynamic-import rule or
suppression was weakened.

The final `pnpm build && pnpm format:support:check` route authenticates
the complete built corpus after all metadata and test registration changes;
previous build-custody records must not be rewritten.

Final native runtime controls passed 6/6 with no skips; CMS pin positive and
rejecting controls passed 2/2. Strict compilation, typed lint and the actual
FMS/CMS graph passed (40 Account/core, 3 contract and 18 HTTP/server source
files). Failure evidence from the earlier misplaced dynamic import and lint
diagnostics remains in the external qualification receipt. This is focused
qualification, not a full `pnpm check`, provider/database run, hosted CI,
central admission or production rollout claim.

Ordinary pnpm installation automatically added four exact fresh-version
`minimumReleaseAgeExclude` entries in the isolated TEST manifest. They are
preserved as a separate TEST delta and are not part of the production patch.
A single frozen installation with the original exclusion list and a warm
verified store failed with the exact
`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` for those four versions, while both
workspace and lock bytes remained unchanged. No age/peer policy was relaxed.
For an ordinary production installation, wait until after
2026-12-28T07:26:23Z (the last selected publication plus the current 24-hour
window), or obtain an explicit reviewed decision for only those four exact
versions using the retained official-byte and provenance evidence. The source
patch and public lock alone do not waive that policy.

## Historical 0.8 preparation checkpoint

This is an isolated preparation checkpoint from Identity main
`9e180fff936440bd12915de2cba0fe4de1cfbfc7`. Production remains on Assembly/Core
0.8.0, Resources 0.2.2 and development-only Conformance 0.5.2. Get Modular
[#290](https://github.com/agent-teams-ai/get-modular/pull/290) is a separate
candidate; no candidate package, deployment or production admission is selected
by this change. The delivery guard in `createIdentity` stays until the successor
is delivered and independently adopted here.

## Historical 0.8 reviewed standard pin

The 0.8 preparation profile reviewed CMS commit
`053f0577e363ffce7dfd0375d5aefe8824ab6ec5`, complete-document SHA-256
`10ab5f59997da8163b24fdab534d73782ef3bfe0af6365f110f99ad1b8a2de4c`, against
the original ADR-0001 pin `a5f41853200aed26d692e89d768185013d629a12`.
ADR-0001 and its historical bytes are unchanged. The retained
[comparison](../../architecture/get-modular/cms-review-20261226/comparison.json)
was produced by the Get Modular comparison tool from exact Git objects; its
generated `review: pending` marks tool output, not an automatic acceptance.
This document records the human-readable applicability review.

The complete-document delta contains four hunks. The dynamic lifecycle section
now distinguishes public package release from G1 and product adoption. Identity
does not select that package or a dynamic profile. The Assembly section adds a
262144-provider-reference diagnostic allocation ceiling and bounded unresolved
binding diagnostics. Identity's fixed Account/Identity and HTTP/server groups
remain far below that ceiling; their selections, contracts, behavior and package
pins do not change. No migration to Effect, Observation or LMU is claimed.

`pnpm architecture:check` now authenticates the actual retained complete document
and its comparison target against the current profile before checking layouts.
Rejecting tests cover changed commit, hash, anchor, document bytes and absent
comparison evidence. A comparison does not prove whole-consumer conformance.
The original adoption's full lifetime, smoke/oracle and current-source acceptance
obligations remain with Identity; this narrow checkpoint does not certify them.

## Owning entries and diagnostic migration

Both owning entries use the supported 0.8 form
`implement(declaration, factory, scoped)`. This lets the declared adapter carry
its scope requirement through grouped preparation in the proposed successor.
The Host supplies its current `scope.resources` and construction `signal`.
`createIdentity(options, signal, scope)` now requires `Resources` in TypeScript;
the existing server caller already passes it. The runtime guard still refuses a
JavaScript delivery caller without a scope before acquisition.
Failed construction now includes its stable Assembly code and implementation ID
in the outer error message, while retaining the original outcome as its cause;
cancellation remains distinct. Raw provider causes are not added to that message.

The module, implementation and capability IDs remain unchanged. The Account
implementation stays `identity/account-postgres-keycloak`. Its old prewrapped
scope label `identity/account-events` was not its implementation identity.
Assembly now gives its module scope the existing implementation ID. With server
root `identity-server` and recipient `gettok`, the affected cleanup debt array
changes deliberately:

```text
before: ["identity-server", "identity/account-events", "jetstream-gettok"]
after:  ["identity-server", "identity/account-postgres-keycloak", "jetstream-gettok"]
```

The HTTP label is already `identity/http-fastify-connect` and remains unchanged.
No ID alias, compatibility shim, second graph node, storage migration or cleanup
policy change is introduced. The no-delivery Account branch remains borrow-only;
its PostgreSQL pool stays Host-owned. Publisher release still retries a failed
callback and reports its own debt until it succeeds.

The source audit found one in-repository debt reader: `apps/server/src/main.ts`
emits `identity.cleanup-incomplete` with each raw `path` array and `state`. It has
no label-specific filter. No in-repository suppression, alert rule or persisted
path matcher for the old label was found. External operational configuration was
not available and is not qualified by this source audit.

**Operational marker before activation:** the deployment owner must update any
external alert/suppression/path matcher to the new Account label and keep a
dual-read query for historical logs containing either label. Preserve array
segment boundaries; a slash inside an implementation ID is not a path separator.
No runtime dual-write or alias is added. Keep activation pending until that
external configuration review is recorded.

## Mechanism, Effect and qualification boundary

The shared owner is Get Modular's existing Assembly adapter and Resources scope
mechanism. Identity only changes its outer wiring, standard evidence and tests;
domain, application, persistence and publication policy stay in Identity. A
consumer-local validator or lifecycle wrapper would duplicate the shared owner
and would not have the successor's authenticated scope semantics.

Effect is absent from this consumer's selected dependency graph. Native Effect
construction has a different execution/error/finalization contract; adding it
would not be a syntax migration and is outside this checkpoint. Static entry
adaptation does not create a live-replacement claim. Identity's separate update
and production-admission work retains its existing owner and pending evidence.

The Account fixture runs the actual entry and real Assembly/Resources while
replacing only the JetStream publisher with a typed TEST port. It never contacts
NATS, Keycloak or PostgreSQL. It checks missing ownership, cancellation, closed
scope refusal, the exact failed-cleanup path and retry, and borrowed-pool custody.
Its native Node subprocess is needed only for the test runner's startup-only ESM
mock flag; it is not another product process executor. The ordinary test runner
and strict aggregate program include this fixture and its wrapper.

Executed 0.8 checks, successor TEST-copy evidence and remaining gates are recorded
below after execution. Full native database/provider qualification and external
operational review remain separate; this preparation does not run production.

## Executed checkpoint, 2026-12-26

On Node 26.11.1 / pnpm 11.20.0 / Stack TypeScript 7.0.2, the registry 0.8
checkpoint passed build, strict typecheck, typed lint, actual FMS/CMS graph,
source coverage, Foundation's complete static check and format scope admission.
The focused runner passed its four entries (including four Account child cases);
the earlier unchanged TCP regression checkpoint passed all ten outer cases.
The retained comparison files use the existing native-input hash authority;
formatting must not rewrite their exact bytes.

The isolated `identity-TEST-290` copy installed all four matched TEST archives
from Get Modular `8dfb670b6a10d5960d14c21e752fa1a052287cda`. Build and strict
positive/negative grouped-scope probes passed. Six runtime cases passed, including
missing/foreign scope refusal as `assembly.run.invalid-context`, phase `context`,
Account implementation ID, empty created journal and zero calls to an earlier
pure sentinel. This cohort's archive version labels are not registry releases.
The pending successor combining #290 and #299 needs its own exact versioned
archive qualification; these observations must not be relabeled as that result.

Full native `check` / `check:fast`, native provider qualification and actual format
execution remain pending. This host has Go 1.27.2 rather than required 1.27.4,
and no `protoc-gen-connect-go`; no fresh disposable `identity_test` database was
provisioned for this task. No database/provider/production run, push or PR was
performed. The external diagnostic-reader review remains the activation marker
above. This checkpoint is preparation, not a complete consumer-admission claim.
