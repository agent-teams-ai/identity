# Identity documentation

Read the [repository instructions](../AGENTS.md) first. This index separates proposed work from observed evidence. It is not a new architecture decision or implementation claim.

## Choose a task

| Task                                                      | Start here                                                                                                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Understand the service scope and current entry point      | [Repository README](../README.md), [bootstrap plan](../BOOTSTRAP.md)                                                                                                                     |
| Plan or resume the implementation                         | [identity service implementation plan](plans/identity-service-implementation-plan.md)                                                                                                    |
| Review source and dependency assumptions                  | [modules and http source audit 2026 11 26](research/modules-and-http-source-audit-2026-11-26.md); [modules source freshness 2026 11 26](research/modules-source-freshness-2026-11-26.md) |
| Configure Google sign-in and hand off secret installation | [Google operator handoff](operations/google-sign-in-handoff.md)                                                                                                                          |
| Review historical checkpoints                             | [identity plan review 2026 11 26](reviews/identity-plan-review-2026-11-26.md)                                                                                                            |

## Document organization

- [Plans](plans/identity-service-implementation-plan.md): implementation intent, sequencing and explicit remaining work.
- [Operations](operations/google-sign-in-handoff.md): observed configuration state and operator handoff.
- [Research](research/modules-and-http-source-audit-2026-11-26.md): source observations and architectural inputs; not accepted policy by default.
- [Reviews](reviews/identity-plan-review-2026-11-26.md): dated review findings and evidence; do not infer implementation completion.

Place new documents by responsibility, link them from the owning route, and keep existing references stable. Do not copy plans into agent instructions, equate a proposal with a decision, or treat earlier verification as current runtime evidence.

## Paradev implementation reference (2026-12-02; advisory)

[Central source-pinned research dossier](https://github.com/agent-teams-ai/engineering-research/blob/bac02d07ee3bce3a0b4b2efd318ce0510c9597e7/docs/competitors/competitor-watchlist.md#paradev-targeted-source-audit-2026-12-02) (PD-04, PD-06, PD-16). Study organization, actor and permission modeling as an external implementation example. Preserve existing Identity responsibility and the owner-selected Keycloak/OpenFGA direction; tuples or tables are not end-to-end revocation or isolation evidence.

Reference only: inspected source and documented claims, no executed competitor benchmark or adoption. Reconcile current owner evidence, existing contracts and counterexamples before considering a change; no new implementation is authorized by this link.
