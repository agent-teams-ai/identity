# Identity

Shared account identity and authentication integration for Agent Teams products.
The expanded service is being implemented with **GetTok as its first consumer**.

The current implementation contains the account domain and semantic ports,
PostgreSQL persistence, Keycloak token boundary, versioned Protobuf/Connect
contracts with TypeScript and Go bindings, and a Fastify HTTP Host. Products
retain their local users, permissions, sessions and integration credentials.

[Management](https://github.com/agent-teams-ai/agent-teams-management) is the
independent candidate owner of reusable product-principal, membership, role and
grant administration; see its [authority boundary proposal](https://github.com/agent-teams-ai/agent-teams-management/blob/main/docs/architecture/authority-and-product-boundary.md).
Identity retains account/authentication bindings and lifecycle. [Agent Teams Frontend](https://github.com/agent-teams-ai/agent-teams-frontend)
owns its target-bound client/session integration, optionally composing the
neutral [UI Foundation](https://github.com/agent-teams-ai/ui-foundation).
Neither UI nor product authorization becomes an Identity runtime dependency;
existing account/consumer contracts and implementation scope remain unchanged.

The [terminal-purpose TEST contract](docs/contracts/identity-v1-test-candidate.md#terminal-purpose-cleanup-participation)
adds authenticated recipient-scoped pending/repair pages and exact cleanup
receipt reporting. Its separate workload clients acquire no ordinary status
rights. Product fences, physical deletion and retention/recovery decisions stay
with their owners; a recorded receipt alone does not qualify those operations.

This is an implementation checkpoint under qualification. It does not represent
a completed service rollout or claim that later recovery, independent-factor,
durable delivery and operational phases have shipped. The Keycloak ordinary
login profile cannot be used as independent continuity evidence.

## Universal SDK

Identity adopts the organization **S — Service SDK** profile. Identity owns
the service contract and native Buf/TypeScript/Go generators; the shared,
development-only Engineering Foundation API owns generated-output observation.
Read the [organization standard](https://github.com/agent-teams-ai/.github/blob/d0a65c6c702e1783dd5ab606371b6ce3797f850b/docs/universal-sdk-standard.md),
the [Foundation authoring guide](https://github.com/agent-teams-ai/engineering-foundation/blob/16832670cbbb501342bc90971961a38aaa78d00c/docs/reference/universal-sdk.md)
and the [Identity adoption record](BOOTSTRAP.md#universal-sdk-service-profile).
Run `pnpm sdk:check` for shared and native checks, and `pnpm sdk:generate`
only for explicit generation. The published Identity contracts package has no
Foundation runtime dependency.

## Architecture and implementation

- [Architecture and phased implementation plan](docs/plans/identity-service-implementation-plan.md)
- [Bootstrap, shared-tooling pins and admission prerequisites](BOOTSTRAP.md)
- [Accepted architecture decisions](docs/decisions/README.md)
- [Module adoption and native contract ownership](docs/architecture/module-adoption.md)
- [Single FMS/CMS source profile](architecture/foundation/feature-modules.json)
- [Versioned public contract](packages/contracts/README.md)
- [Universal SDK Service profile adoption](BOOTSTRAP.md#universal-sdk-service-profile)
- [Source audit: module contracts and Discord HTTP boundary](docs/research/modules-and-http-source-audit-2026-11-26.md)
- [Plan source refresh](docs/research/modules-source-freshness-2026-11-26.md)
- [Plan review record and its limits](docs/reviews/identity-plan-review-2026-11-26.md)

Direct GitHub/GitLab login through the broker remains the intended product
journey, without an intermediate Google account. Provider consent and product
repository authorization are separate grants. The first consumer work belongs
to GetTok; [Review Router's integration plan](https://github.com/777genius/review-router-ai/blob/docs/unified-identity-scm-plan-20261126/ai-docs/plans/2026-11-26-unified-identity-and-scm-connections.md)
remains available for its later owning implementation.

## Development

Read [AGENTS.md](AGENTS.md) for exact native prerequisites, commands, ownership
and publication rules. Use the pinned Node/pnpm graph and Stack's public
toolchain. `pnpm check` compiles real source, checks the architecture and complete
quality scope, validates native contracts, and runs focused mandatory tests.
Database and provider checks require their actual disposable services.

Central admission, managed Docs adoption, native qualification and production
rollout are separate evidence. Their current state is recorded in BOOTSTRAP and
the owning PR checks; local source or a static profile alone does not prove them.

See the [documentation map](docs/README.md) for task-oriented navigation.
