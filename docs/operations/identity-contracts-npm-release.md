# Identity contracts npm release runbook

Supported version `0.1.0` is published with verified archive integrity,
signatures, provenance and SBOM. Registry metadata identifies `latest=0.1.0`,
`bootstrap=0.0.0` and the exact bootstrap deprecation notice. The unsupported
`0.0.0` artifact must never be used by Review Router, GetTok or another
production consumer. Retain the exact-revision workflow artifacts alongside
these registry observations; an accepted publication does not make a failed
bootstrap run successful.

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

The bootstrap workflow is deliberately manual. A temporary token authorizes
required package mutations; matching published state can be verified without it.
It publishes or reconciles the unsupported `0.0.0` archive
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
republish is needed. The normal supported `0.1.0` publication subsequently
assigned `latest` without a separate tag-governance operation.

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
4. It verifies the registry SHA-512 integrity, the `bootstrap` tag,
   the deprecation notice and the package signature/provenance. Retain the
   `identity-contracts-bootstrap-<commit>` artifact as the bootstrap receipt.

### Optional bootstrap tag repair

The release workflow contains a separate manual `repair-bootstrap-tags`
operation. It is unused and unconfigured: `npm-publish` permits protected release
tags only, and the npm Trusted Publisher allows publishing without
`manageDistTags`. Standard tagged releases do not require that permission or a
`main` deployment exception. Enabling or dispatching the manual repair requires
a separate reviewed operator decision; it is unnecessary for the current
supported `latest` value.

If the version already exists, the workflow proceeds only when its registry
integrity exactly matches the newly built archive. Different bytes fail closed.
An exact existing deprecation notice is verified without another PUT. A missing
notice requires a nonempty temporary credential before writing; a different
notice, failed lookup or malformed response refuses without overwriting it.
Matching artifact and metadata verification needs no npm secret.

Publication acceptance can precede registry visibility. Both workflows wait up
to five minutes for the exact version and archive integrity before metadata
operations. A visibility timeout retains the computed archive and pending
receipt; reconcile them without repeating publication. Post-pack failures retain
the existing non-secret evidence artifact.

The bootstrap workflow records the exact current tag state and refuses success
when `latest` points to unsupported `0.0.0`; it performs no tag mutation.
Both official workflows share one publication concurrency group without
cancellation. Preserve every unrelated tag and serialize owner CLI publication
with these workflows.

### Remove the temporary credential

Immediately after the required package mutations, including when further
read-only verification remains:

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

Create the GitHub environment `npm-publish`, require owner approval, and limit
deployment to the protected release tag pattern `identity-contracts-v*`.
Protect that tag pattern so only the owner can create release tags. Publishing
and standalone tag governance have separate npm permissions; the normal tagged
release requires only publish permission.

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

| Gate | Recorded evidence |
| --- | --- |
| Package preparation | Merged [#23](https://github.com/agent-teams-ai/identity/pull/23), main `6727046d621e409317a2a488fbe29d32684840a3` |
| Unsupported `0.0.0` | Original accepted publication [47432000095](https://github.com/agent-teams-ai/identity/actions/runs/47432000095); exact registry integrity and deprecation verified |
| Bootstrap reconciliation | [47447016552](https://github.com/agent-teams-ai/identity/actions/runs/47447016552) failed at an unchanged deprecation PUT with E422 before tag or signature checks; retain exact-revision verification runs and artifacts separately |
| Supported `latest` | `0.1.0`; `bootstrap` remains `0.0.0` |
| Temporary credential cleanup | GitHub environment secret absent and npm token deletion verified, `2026-12-04T23:44:15Z` |
| npm Trusted Publisher | Status Valid after the supported OIDC publication; standalone tag permission disabled |
| First supported release | `0.1.0`, source `32fdc1b768f8245f8e38a3e8544671868d205027`, [47446146373](https://github.com/agent-teams-ai/identity/actions/runs/47446146373); original and registry archives, signatures, provenance and SBOM verified |
| Optional manual tag repair | Unused and unconfigured |
| Review Router R6 registry pin | Separate consumer adoption |
| Staging rollout and E2E | Not run |
| Production | Explicitly out of scope |
