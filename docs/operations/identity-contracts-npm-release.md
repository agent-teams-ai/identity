# Identity contracts npm release runbook

Status: supported version `0.1.0` is published with verified archive integrity,
signatures, provenance and SBOM. Final bootstrap reconciliation remains pending.
The unsupported `0.0.0` artifact must never be used by Review Router, GetTok or
another production consumer.

## Release boundaries

- The Identity repository owns the contracts source, build, package archive and
  release workflow.
- The one-time bootstrap creates the npm package without making the bootstrap
  version the `latest` release.
- Subsequent supported releases use npm Trusted Publishing from GitHub Actions
  OIDC. No persistent npm publish token is required.
- Consumer adoption is a separate reviewed change. Pin an exact supported
  version and its registry integrity; never use `0.0.0`, a local tarball, a
  workspace link or a moving branch as a production dependency.
- The package release does not deploy or activate Identity in any environment.

## 1. Merge the package preparation

Merge the reviewed package-preparation PR only after its exact-head Identity CI,
native authentication, PostgreSQL recovery, GetTok conformance, repository
admission, package candidate build and isolated npm-consumer smoke test pass.

After merge, record the exact protected-main commit. Do not use the PR merge
ref or an earlier candidate revision for bootstrap.

## 2. One-time npm bootstrap

The bootstrap workflow is deliberately manual and token-based only for this
one operation. It publishes `0.0.0` with the `bootstrap` dist-tag, verifies
the exact archive integrity, and deprecates that version. After building and
checking the reviewed source, it temporarily changes only the package manifest
version for packing and restores the original bytes before registry operations.
The receipt records the source version and both manifest hashes separately from
the bootstrap artifact version.

### Prepare the temporary credential

1. On npmjs.com, create a granular access token with write/publish access to
   `@agent-teams/identity-contracts`. If the unpublished package cannot be
   selected, use the owner's explicitly approved temporary `@agent-teams`
   package scope without organization-management permissions. Enable the
   bypass-2FA option required for a non-interactive publish and set the shortest
   available expiry, no longer than 24 hours. Revoke this token after bootstrap.
2. Record the token's creation and expiry timestamps in UTC ISO 8601 format.
   Never paste the token into chat, a workflow input, a source file or a log.
3. In the Identity repository, configure the GitHub environment
   `npm-package-bootstrap`. Restrict it to the protected `main` branch and
   require owner approval. Add the temporary token as the environment secret
   `NPM_PACKAGE_BOOTSTRAP_TOKEN`.

### Run and verify

1. Open Actions → **Identity contracts npm bootstrap** and dispatch it from
   `main`.
2. Supply the exact protected-main commit, token creation time and token expiry
   time. The workflow rejects any commit that is not the current `main` HEAD or
   a recorded credential lifetime exceeding 24 hours. An available mutation
   credential must also be unexpired and no older than 24 hours. Without a
   credential, the original timestamps describe its historical window.
3. The workflow checks the exact main CI evidence, installs the frozen graph,
   builds the workspace, verifies the native contracts, packs the package,
   checks the packed manifest and contents, and publishes the exact archive
   with `--access public --tag bootstrap --provenance`.
4. It verifies the registry SHA-512 integrity, the `bootstrap` tag, the
   deprecation notice and the package signature/provenance. Retain the
   `identity-contracts-bootstrap-<commit>` artifact as the bootstrap receipt.

If the version already exists, the workflow proceeds only when its registry
integrity exactly matches the newly built archive. Different bytes fail closed.
An exact existing deprecation notice is verified without another write. Public
read-only reconciliation needs no npm secret when the artifact and metadata
already match; publication, a changed notice or removal of unsupported `latest`
requires a nonempty temporary credential. Lookup errors and malformed responses
refuse before the corresponding mutation.

Publication acceptance can precede registry visibility. Both workflows wait up
to five minutes for the exact version and archive integrity before metadata
operations. A visibility timeout retains the computed archive and pending
receipt; reconcile them without repeating publication. Post-pack failures retain
the existing non-secret evidence artifact.

Bootstrap removes `latest` only when its fresh value equals unsupported `0.0.0`
and verifies every other tag is unchanged. Both official workflows share one
publication concurrency group without cancellation. The owner must also serialize
CLI publication through this repair because npm tag removal has no version-CAS
option. A supported or foreign `latest` value is preserved.

### Remove the temporary credential

Immediately after the required package mutations, including when final read-only
verification is still pending:

- Delete `NPM_PACKAGE_BOOTSTRAP_TOKEN` from the GitHub environment.
- Revoke the granular npm token on npmjs.com.
- Confirm the package still has no `latest` tag pointing to `0.0.0`.
- Keep the bootstrap evidence artifact; it contains no credential.

Do not proceed if the registry bytes, dist-tag or deprecation state differ from
the recorded bootstrap evidence.

### Recover metadata after accepted publication

Retain the original failed run and its archive integrity. An accepted publication
must not be repeated to repair metadata. If standalone removal of unsupported
`latest` is denied but the supported release is fully qualified, its normal OIDC
publication can assign the supported `latest` value. Reconcile the unchanged
bootstrap archive afterward, preserving that supported tag and an already exact
deprecation notice without writes. Credential revocation does not prevent this
read-only verification; retain its original creation and expiry timestamps.

The initial bootstrap publication was accepted in run
[47432000095](https://github.com/agent-teams-ai/identity/actions/runs/47432000095).
The supported release completed in run
[47446146373](https://github.com/agent-teams-ai/identity/actions/runs/47446146373)
before final bootstrap closure. Run
[47447016552](https://github.com/agent-teams-ai/identity/actions/runs/47447016552)
then refused an unchanged deprecation PUT with E422 before tag or signature
verification. The published bytes and existing metadata remain the reconciliation
inputs; that failed run is not a successful bootstrap receipt.

## 3. Configure npm Trusted Publishing

After the package exists on npm, configure a trusted publisher in the package's
npm settings:

| Field               | Exact value                      |
| ------------------- | -------------------------------- |
| Provider            | GitHub Actions                   |
| Organization / user | `agent-teams-ai`                 |
| Repository          | `identity`                       |
| Workflow filename   | `identity-contracts-release.yml` |
| Environment         | `npm-publish`                    |
| Allowed action      | `npm publish`                    |

Create the GitHub environment `npm-publish`, require owner approval, and limit
deployment to the protected release tag pattern `identity-contracts-v*`.
Protect that tag pattern so only the owner can create release tags.

A newly configured npm trusted publisher must complete its first successful
publish within two days or the configuration expires. Schedule the first
supported release immediately after configuration. Use npm CLI 11.5.1 or newer;
the release workflow pins npm 12.2.3.

Official references:

- [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
- [npm provenance](https://docs.npmjs.com/generating-provenance-statements/)
- [npm 2FA and publishing](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/)

## 4. Publish the first supported version

1. Prepare `packages/contracts/package.json` version `0.1.0` and its changelog
   in a separate reviewed PR. This source preparation can precede bootstrap.
   Keep protocol/runtime behavior outside the version-bump PR.
2. Merge only after the exact required checks pass on the final PR head.
3. Create the protected tag `identity-contracts-v0.1.0` on that exact main
   commit.
4. The **Publish Identity contracts** workflow rechecks that the tag is an
   ancestor of protected `main`, verifies exact main CI success, builds and
   packs the archive, installs it in an isolated consumer, then publishes with
   OIDC. It verifies registry integrity and runs `npm audit signatures`.
5. Retain the `identity-contracts-release-<commit>` artifact. The release is
   accepted only when the local archive SHA-512, registry `dist.integrity`,
   downloaded registry tarball and npm signature/provenance verification agree.

The release workflow uses no npm token. A missing or incorrect Trusted Publisher
configuration fails the publish step; do not work around it by adding a
long-lived token.

## 5. Review Router R6 and staging handoff

Only after a supported public version and its integrity are verified:

- Update the optional Review Router Identity integration and its actual-host
  fixture from the local `file:` candidate to the exact published package
  version. Regenerate and commit the consumer lockfile with registry integrity.
- Keep the package as an optional integration dependency; do not add it to the
  native production dependency path.
- Run the existing R6 matrix against the published artifact, including the
  actual Web/worker builds, adapter transport, session/status/closure behavior,
  lifecycle delivery, SCM-consent fencing, denial and rollback cases.
- Prepare a separate staging-only rollout following
  [Review Router's shared-Identity deployment record](https://github.com/777genius/review-router-ai/blob/main/ai-docs/deployments/2026-12-04-shared-identity-adoption.md).
  Reconcile the actual image and database state before applying migration
  `000174_central_owner_adoption`. Verify the exact live client/policy
  readback, HTTPS/TLS, callback URLs and separate human/status/closure
  credentials. Keep secrets in the existing environment secret manager.
- Preserve the native default until the staging evidence is accepted. Do not
  change production clients, secrets, configuration or user ownership.

Rollback must pin a previously published supported version and its exact
integrity. Preserve migration `000174`, lifecycle floors, closure fences and
the ever-bound-owner guard. Native rollback remains valid only for never-bound
owners; already-bound owners require the central path to be restored.

## Completion record

| Gate                                       | Status                  |
| ------------------------------------------ | ----------------------- |
| Package preparation PR                     | Merged: [#23](https://github.com/agent-teams-ai/identity/pull/23), main `6727046d621e409317a2a488fbe29d32684840a3` |
| One-time npm bootstrap `0.0.0`             | Published and deprecated; final read-only verification pending |
| Bootstrap token revoked and secret removed | Not run                 |
| npm Trusted Publisher configured           | Validated by supported OIDC release |
| First supported release                    | `0.1.0`, run [47446146373](https://github.com/agent-teams-ai/identity/actions/runs/47446146373); archive, registry, signatures, provenance and SBOM verified |
| Review Router R6 exact registry pin        | Separate consumer adoption pending |
| Staging rollout and E2E                    | Not run                 |
| Production                                 | Explicitly out of scope |