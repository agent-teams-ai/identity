# Identity PostgreSQL 18.7 recovery drill

The [native recovery workflow](../../.github/workflows/identity-postgres-restore.yml)
uses the exact PostgreSQL 18.7 container digest already exercised by Identity
CI. It applies the actual versioned `0001_accounts.sql` migration to an
isolated `identity_test` database. A package-owned native fixture calls the
production account API and PostgreSQL adapter to admit three accounts, verifies
each original receipt can replay, then applies real suspend, close and global
logout transitions. The workflow uses `pg_dump --format=custom` / `pg_restore`
to restore this state into a separate `identity_restore_test` database.

The restored production API must expose the original lifecycle state, revision,
security epoch and attachment to its owner and attached workload. It must reject
each original receipt and a new admission attempt using the same pre-transition
actor, return `PERMISSION_DENIED` to an unattached consumer, and refuse to enable
the closed account. Suspended/closed status remains readable under the existing
contract; that observation does not grant admission. Original proof timestamps
and deadlines are read from the restored receipts, without renewing authority.

Separate SQL checks retain the schema version, all three accounts and old
receipts, bindings, attachments, six undelivered events, six audit records and
the closed account's pending cleanup participant. The disposable fixture actors
enter at the already verified account boundary; this drill does not authenticate
them through Keycloak. Source and destination names are explicit loopback TEST
databases. The snapshot stays in the runner's temporary directory.

This qualifies the restored database's account fences through the production
account API. Keycloak realm restoration, authority incarnation migration,
credential-custody backups, provider key rotation, application reactivation and
recovery point/time objectives remain unqualified. A production release still
requires the P6 runbook, full multi-service recovery exercise, approved retention
policy and live credential/provider profile.

## HTTP shutdown qualification

The required real TCP test in `apps/server/tests/features/http/connect-http.test.ts`
holds an incomplete request after the actual Fastify/Connect host has accepted
its headers. Two concurrent shutdown callers must share the same cleanup flight,
the pending socket must physically close, the incomplete request must never
reach the account use case, and the listener must refuse a new connection.
The five-second test deadline also aborts its owned sockets on failure.
The named execution contract makes this scenario mandatory in `pnpm test`;
its result belongs to the exact source commit on which that command executes.
This qualifies HTTP shutdown separately from the database restore drill and
does not establish a production capacity or recovery-time objective.

## Native database transport outage

The existing `replicated-closure.native.ts` entry in the native authentication
route also requires a bounded database transport outage and recovery on both
public Identity server processes. Each process connects to the actual loopback
`identity_test` database through its own TEST TCP relay. The relay forwards
uninterpreted PostgreSQL bytes; it cannot supply a database response. Successful
readiness and sixteen parallel public status requests, together with observed
traffic in both directions, establish the positive starting condition.

The fixture disables both relays and waits for all existing database sockets to
close before the negative wave. Both running processes must return readiness
503 and liveness 200. Every status request in the sixteen-request negative wave
must fail with typed Connect `Unavailable`; stale ACTIVE evidence, authentication
refusal, cancellation or a request timeout cannot satisfy that assertion. The
same processes must recover readiness 200 and the original account, revision,
security epoch, attachment and cutoffs when forwarding resumes. A newer status
observation time is allowed.

An independent direct PostgreSQL connection compares the original resolution
receipt before, during and after the outage. Its complete stored contents must
remain unchanged, and both its original status and proof deadlines must still
be live. This phase issues no replacement token or ResolveSelf request. It uses
a twenty-second TEST phase bound inside the existing ninety-second fixture and
retains the five-second RPC limit. All started requests are joined before a
failure escapes, and public processes finish before their database relays are
closed. The previous committed terminal response loss, restart, exact replay
and cleanup assertions remain mandatory.

The launcher accepts the new outage/recovery markers only with all existing
native process markers after owned cleanup. These are acceptance requirements;
source presence does not establish an executed result. A pass belongs to its
exact checked source and records this finite availability probe. It does not
qualify production load, saturation, latency targets, recovery objectives,
provider outage, stale-backup recovery or consumer-fence convergence.
