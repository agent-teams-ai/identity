# Identity contracts npm release runbook

Status: release automation is prepared, but the package is not published. The
reviewed source version can be prepared before bootstrap. The bootstrap archive
uses the unsupported version `0.0.0`, which must never be used by Review Router,
GetTok or another production consumer.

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
one operation. It publishes or reconciles the unsupported `0.0.0` archive
under the `bootstrap` dist-tag, verifies the exact archive integrity, and
deprecates that version. After building and checking the reviewed source, it
temporarily changes only the package manifest version for packing and restores
the original bytes before registry operations. The receipt records the source
version and both manifest hashes separately from the bootstrap artifact version.

The first bootstrap run on main `32fdc1b768f8245f8e38a3e8544671868d205027`
found the exact same archive already published. Registry integrity matched
`sha512-1pk2Xsqctd3XSJGFtzv6CR1FOjZ+e6lrLPGGuiejeYZEubDs0GKEqzbyrV7ADGeyvmgy7UXVtpuy7JNaNZMAzw==`,
and deprecation succeeded. The temporary granular token returned HTTP 403 for
removing the `latest` dist-tag. The bootstrap artifact is retained; no package
republish is needed. Complete the one-time tag repair below through npm OIDC.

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
   time. The workflow rejects any commit that is not the current `main` HEAD,
   any token older than 24 hours, and any token whose lifetime exceeds 24 hours.
3. The workflow checks the exact main CI evidence, installs the frozen graph,
   builds the workspace, verifies the native contracts, packs the package,
   checks the packed manifest and contents, and publishes the exact archive
   with `--access public --tag bootstrap --provenance`.
4. It verifies the registry SHA-512 integrity, the `bootstrap` tag,
   the deprecation notice and the package signature/provenance. Retain the
   `identity-contracts-bootstrap-<commit>` artifact as the bootstrap receipt.

### Repair the bootstrap-only `latest` tag through npm OIDC

The bootstrap granular token can publish and deprecate, but npm may reject
dist-tag governance writes from a bypass-2FA token. Do not retry publication or
weaken the tag guard. The release workflow now has a separate manual
`repair-bootstrap-tags` operation using the same npm Trusted Publisher and
OIDC identity as supported releases.

1. Configure the npm Trusted Publisher described in section 3, including the
   explicit **Allow npm dist-tag** permission. npm requires this opt-in for
   OIDC tag operations; publish permission alone is insufficient.
2. In Actions → **Publish Identity contracts**, run the workflow from protected
   `main` with:
   - operation: `repair-bootstrap-tags`
   - expected commit: the exact protected `main` HEAD after this repair PR is merged (copy the full SHA from the Actions ref; it must equal the dispatch ref)
   - expected integrity: the exact SHA-512 value above
3. The repair job verifies the exact protected-main revision, published bytes,
   deprecation notice and `bootstrap` tag. It removes `latest` only if it
   still points to `0.0.0`, preserves every other tag, then verifies the
   registry state and retains a non-secret evidence artifact.
4. Compare the repair evidence with the retained bootstrap artifact from run
   [`47445272960`](https://github.com/agent-teams-ai/identity/actions/runs/47445272960),
   artifact `15899521678`. Both must identify the same package version and
   SHA-512 integrity. Their source revisions intentionally differ: the
   bootstrap receipt records the package source commit `32fdc1b`, while the
   repair receipt records the protected-main commit containing this OIDC job.
   Do not publish or repack the bootstrap version.
5. The repair workflow uses OIDC and does not need the bootstrap token.
   Since publish/reconciliation and deprecation already succeeded in run
   `47445272960`, immediately delete `NPM_PACKAGE_BOOTSTRAP_TOKEN` from the
   `npm-package-bootstrap` GitHub environment and revoke the granular npm token.
   Do not keep a package-write token active while waiting for tag repair.

If the version already exists, the workflow proceeds only when its registry
integrity exactly matches the newly built archive. Different bytes fail closed.

Publication acceptance can precede registry visibility. Both workflows wait up
to five minutes for the exact version and archive integrity before metadata
operations. A visibility timeout retains the computed archive and pending
receipt; reconcile them without repeating publication. Post-pack failures retain
the existing non-secret evidence artifact.

The bootstrap workflow records the exact current tag state and flags whether
`latest` points to unsupported `0.0.0`; it does not perform tag governance.
The OIDC repair operation in the release workflow removes `latest` only when
it still equals `0.0.0` and verifies every other tag is unchanged, using the
opt-in `manageDistTags` permission. Both official workflows share one publication
concurrency group without cancellation. The owner must also serialize CLI
publication through this repair because npm tag removal has no version-CAS
option. A supported or foreign `latest` value is preserved.

### Remove the temporary credential

Immediately after successful bootstrap:

- Delete `NPM_PACKAGE_BOOTSTRAP_TOKEN` from the GitHub environment.
- Revoke the granular npm token on npmjs.com.
- Confirm the package still has no `latest` tag pointing to `0.0.0`.
- Keep the bootstrap evidence artifact; it contains no credential.

Do not proceed if the registry bytes, dist-tag or deprecation state differ from
the recorded bootstrap evidence.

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

Also enable **Allow npm dist-tag** for this trusted publisher. This permission
is opt-in and independent of publishing; npm CLI 12.2.3 supports OIDC dist-tag
operations. Without it, the tag-repair workflow fails closed.

Create the GitHub environment `npm-publish` and require owner approval.
Allow deployments only from protected `main` (for the guarded one-time
bootstrap tag repair) and the protected release tag pattern
`identity-contracts-v*` (for supported releases). Protect that tag pattern so
only the owner can create release tags.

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
| One-time npm bootstrap `0.0.0`             | Published, exact integrity verified; deprecated |
| Bootstrap-only `latest` tag removed        | Pending OIDC `manageDistTags` repair |
| Bootstrap token revoked and secret removed | Owner cleanup pending; token no longer needed |
| npm Trusted Publisher configured           | Pending owner setup with `manageDistTags` |
| First supported release                    | Not published           |
| Review Router R6 exact registry pin        | Pending publication     |
| Staging rollout and E2E                    | Not run                 |
| Production                                 | Explicitly out of scope |