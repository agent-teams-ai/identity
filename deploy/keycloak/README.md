# Disposable native Keycloak profile

`realm-test.json` is a non-production realm for the real provider qualification
fixture. Its credentials come from environment substitution; it contains only
the synthetic `fixture-person` and `fixture-gettok` accounts. Never import it into a real identity
realm or replace production secrets with these fixtures.

## User profile policy

`user-profile.json` is the complete environment-independent profile configuration.
Personal `firstName` and `lastName` are optional metadata. Email remains required
for users; existing validators, field permissions and metadata groups remain in
place. A Google account without a family name therefore reaches central email
verification without inventing a surname.

Apply this full JSON through the private Admin API's realm `users/profile`
endpoint. The native profile PUT returns HTTP 200 with the complete stored
configuration; require full response and GET readback equality. Inspect existing
configuration and review any unrelated delta before updating an existing realm.
Removing `required` makes a name optional; `required: {}` means always required
in the pinned Keycloak implementation. This config update requires no Identity
API image rebuild and changes no broker, client, no-link or email-verification
policy.

The native broker qualification installs this same file before enrollment and
uses a fresh Google identity without `family_name`. It still requires the real
central Verify Email action and rejects a product callback before verification.
The profile policy can be installed independently of the disposable realm; never
import the TEST realm or fixture accounts into production.

## Pinned provider

The tested source target is Keycloak **26.8.2**, tag commit
[`e514445f9dcdabc5bdcf67cab56c1e49655de067`](https://github.com/keycloak/keycloak/tree/e514445f9dcdabc5bdcf67cab56c1e49655de067).
Use the [official release archive](https://github.com/keycloak/keycloak/releases/download/26.8.2/keycloak-26.8.2.tar.gz)
with SHA-256
`dd124787283918bc597628887168333465ee2a811a389e0003569e52be7e487f`.
The release archive does not bundle a JVM. The
[November 2026 security advisory](https://www.keycloak.org/2026/11/java4shell-vulnerability-cve-2026-114938)
requires the corrected JVM (OpenJDK 21.0.13.1 for the Java 21 line); the first
26.8.2 container builds must not be treated as equivalent to the fixed
26.8.2-3 image. This repository does not invent an unverified image digest.

The native database qualification target is PostgreSQL **18.7**. An H2
startup is insufficient evidence for the supported production database
route. Record actual provider, JVM, database, source and profile digests in
the execution evidence; a documented version is not an executed check.

## Ordinary flow fixture

The human client accepts Authorization Code with S256 PKCE only. Its audience
mapper permits `identity-api`; the separate workload client receives only
`identity.status:read`. The explicit native `basic` client scope supplies
`sub` and `auth_time`; importing a custom scope list must not accidentally
omit these default mappers.

The pinned archive metadata is in `runtime.json`. The Temurin JDK checksum
was checked against both the official GitHub release digest and the
downloaded vendor checksum file, then against the actual downloaded archive.
The native launcher does not download or substitute runtime artifacts.

The mandatory CI command is:

```sh
node tools/check-native-keycloak.ts
```

Before running it, install and verify the exact Keycloak/JDK archives and
build the repository. Set `KEYCLOAK_HOME`, `JAVA_HOME`, optional `PSQL_BIN`,
and distinct fresh loopback PostgreSQL URLs in
`KEYCLOAK_TEST_DATABASE_URL` (database `keycloak_test`) and
`IDENTITY_TEST_DATABASE_URL` (database `identity_test`). Provide nonempty
disposable `IDENTITY_TEST_CLIENT_SECRET`, `IDENTITY_TEST_WORKLOAD_SECRET`,
`IDENTITY_TEST_USER_PASSWORD`, and set `IDENTITY_TEST_ISSUER` to
`http://127.0.0.1:18080/realms/identity-test`.

The launcher rejects existing user tables instead of truncating a database.
It verifies actual JVM/provider/database versions, applies the real Identity
migration, imports the realm, bounds readiness, and runs
`keycloak-profile.native.js` and `keycloak-service.native.js` from the
compiled test graph. The default native route also requires the signing-key
overlap fixture below. Provider cleanup is mandatory; a cleanup failure fails
the command. A fresh CI job is required after a completed lifecycle test,
which deliberately closes the native fixture subject.

The fixture performs actual form login, code exchange, PKCE failure/replay,
nonce and JWT checks through the production verifier, plus separate workload
authentication and disabled alternate grants. It emits coarse results only;
no token, password or client secret is logged by the fixture. Missing configuration
fails rather than skips. The fixture uses a disposable local password to
exercise the OIDC boundary; GitHub/GitLab broker login and GetTok's actual BFF
callback require their own complete integration checks.

The same native service test admits an independent second TEST consumer
with its own confidential human/workload clients, generated disposable
client secrets and exact callback. Both authenticate the same fixture
person over the real provider and use the same Identity HTTP/Connect
and PostgreSQL service. It checks one account reference, separate
consumer policies and receipts, denial before attachment, and global
lifecycle revocation observed by both consumers. This is not a second
production integration or browser SSO qualification.

The ordinary native-authentication lane also runs `replicated-closure.native.js`.
It starts two separate public `apps/server/dist/main.js` processes against the
same PostgreSQL and Keycloak, using the CLI's `keycloak-primary` authority and
the existing `keycloak-test-v1` TEST incarnation. Concurrent self-resolution
retains one exact receipt, proof and deadline. A bounded loopback proxy forwards
one terminal report unchanged, observes the real `accepted=true` response and
its committed PostgreSQL row, then drops the downstream TCP connection before
returning any response. The same terminal credential, participant tuple and
outcome must replay through the surviving and restarted authority processes.
Pending/repair pages are searched for that account without altering prior
fixture records; conflicting outcomes and the original closed-account login
remain denied. The fixture must join its proxy sockets and every owned process
group before emitting success. This is authority process/transport evidence;
GetTok local-fence convergence after response loss remains a separate consumer
scenario. The new exact-head native execution is required before qualification.

The human client also admits the exact GetTok TEST callback
`http://127.0.0.1:18182/api/v1/auth/central/callback`. Its assigned default
scopes keep `identity.resolve:self` when the BFF explicitly requests
`openid email profile`. The synthetic user's verified contact email is
provided for GetTok's registration policy; it is not an account-linking key.

A human client accepts an interactive sign-in for eight hours. A client that
keeps Keycloak offline sessions may set `maximumAuthenticationAgeSeconds` (up to
400 days) in its own `IDENTITY_CLIENTS_JSON` entry; other clients keep the
default. The setting never lengthens a single proof, which still ends with its
access token after at most 300 seconds. A disabled user cannot refresh.

`sid` is the provider session, not a local product session. This initial
ordinary profile remains bounded by the original access-token expiry, at
most 300 seconds. Machine status does not extend that deadline or prove
instant provider logout. Upstream refresh and durable native logout are
separate qualification requirements before lengthening the admitted lease.

## Signing-key overlap fixture

`keycloak-rotation.native.ts` obtains a real human PKCE credential and warms two
independently created production verifiers in one process. It then uses a
launcher-generated disposable bootstrap admin client to add one higher-priority
`rsa-generated` provider through the actual
Keycloak Admin API. Keycloak owns key generation and storage. The fixture never
exports a private key, changes an existing provider or retires an old key.
The same real login flow must issue a token with a different `kid`; both
warm production verifiers must accept it after refreshing issuer keys and keep
accepting the original unexpired token. Unknown, tampered and malformed tokens
must remain unauthenticated.

The fixture sends 64 distinct unknown-key credentials to each verifier concurrently
inside its initial cooldown, then repeats that bounded burst after the real
cooldown elapses. All 256 attempts must be denied. The first burst must add no
JWKS requests; the second must add exactly two successful exchanges, for four
HTTP exchanges including the two independent initial cache fills. Both original
and rotated credentials must then verify without another fetch. Passive native
Undici diagnostics count actual sends and HTTP 200 responses only for the exact
Keycloak certs endpoint. The observers inspect method, origin, path and status;
they do not inspect credentials, headers or bodies, and unsubscribe on failure
as well as success. Fetch, key material and signature verification stay with
the production adapter and provider.

The existing verifier has a 30-second refresh cooldown, a 300-second cache
maximum age and a three-second fetch timeout. The fixture uses the real clock,
bounded waits from the later warm fill and a 60-second process deadline; it does
not claim immediate rotation admission. Only the default `pnpm test:native-authentication` route
runs this scenario, avoiding repetition in the GetTok consumer lane. The entire
disposable provider is stopped by the existing launcher on success or failure.

The exact 26.8.2 owners are the
[component Admin API](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/services/resources/admin/ComponentResource.java),
[generated RSA factory](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/keys/GeneratedRsaKeyProviderFactory.java)
and [key selection](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/keys/DefaultKeyManager.java).
The pinned [Node 26.11.1 diagnostic channels](https://github.com/nodejs/node/blob/v26.11.1/deps/undici/src/docs/docs/api/DiagnosticsChannel.md)
observe the native HTTP exchanges without patching the client. The existing
[jose 6.2.18 resolver](https://github.com/panva/jose/blob/v6.2.18/src/jwks/remote.ts)
owns each cache, cooldown and shared refresh flight.
A passing run qualifies disposable overlap, two independent warm caches and finite
unknown-key burst suppression. It does not establish an operational load target.
Production rotation scheduling, overlap duration, retirement, compromise response and
multi-process key distribution remain pending operational policy and qualification.

## Native session notification loss in the GetTok join

The ordinary GetTok native case gives one new login a 30-second TEST token.
Its compiled producer command requires the exact loopback `identity-test`
realm and `gettok-test-bff` client, checks that the client originally inherits
the realm's 300-second lifetime, and changes only `access.token.lifespan`.
The consumer registers cleanup before that mutation and restores the absent
attribute immediately after issuance, with complete client readback. Every
previously issued token and session keeps its original expiry. The static realm,
production policy and existing 180-second native test budget are unchanged.

The command verifies the fresh login's actual `sid` belongs to the fixture user
and client, removes that exact native session, then confirms its absence while
all other original native sessions remain. This client has no back-channel
destination or native adapter URL. The scenario therefore qualifies absence of
notification; it does not qualify signed logout-token handling. The command also
reads the one original Identity receipt through a guarded, read-only connection
to `identity_test` and returns only its digest and original proof deadline.

GetTok continues genuine workload status reads after native deletion. The
account remains ACTIVE with the same revision, security epoch, attachment and
cutoffs; its new observation windows extend past the old human proof. The
original cookie still authenticates before that proof expires, then an explicit
replay of the same server-issued cookie returns 401 after its original deadline.
The test retains the exact local session, its unrevoked state, authority receipt,
local owner and balance. Missing provider commands, cleanup or the bounded
`nativeGetTokProviderLogout` completion witness fail the join.

The pinned Keycloak owners are
[single-session deletion](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/services/resources/admin/RealmAdminResource.java),
[user-session readback](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java)
and [client token expiry](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/protocol/oidc/TokenManager.java).
The shortened duration bounds this disposable test. Production D8 control
scope, the numerical lost-delivery horizon and supported notification mechanisms
remain owner decisions. This source requires execution with the matching
producer harness and consumer commits before any native qualification claim.

## Stronger profile remains closed

This realm does not claim D3-A independent continuity. Keycloak's native
current-credential LoA/AIA behavior alone does not preserve the monotone
previously-admitted-factor invariant after factor loss. `acr`, `amr` or a
theme cannot substitute for this enforcement. See the
[qualification decision record](../../docs/reviews/keycloak-profile-qualification-2026-11-26.md)
for the bounded implementation options and required falsifying scenarios.

## Direct social broker setup — operator-only, initially disabled

Consumers distinguish the allowlisted `github`, `gitlab` and `google`
`identity_provider_hint` values. Keycloak's actual identity providers are
separate resources: a list of aliases in a consumer does not configure them.
The optional create-only command below prepares selected **disabled** Keycloak
provider instances, using those three built-in provider IDs. Its existing
default remains GitHub and GitLab. It stores no external provider tokens and does not trust matching
email as a shared-account ownership claim.

The command installs one supported first-broker flow when the supplied alias
is absent: required `idp-review-profile`, then required
`idp-create-user-if-unique`, with their pinned built-in defaults. Missing profile
fields can be completed; a matching existing email or username produces a
conflict instead of linking accounts. `brokerLoginFlow()` exports the same
representation for disposable realm imports. There is no existing-account-link
branch, custom authenticator or new identity ledger. The realm must have
`duplicateEmailsAllowed=false`; provisioning verifies that setting before any
mutation, because the built-in uniqueness check obeys the realm's email policy.

An existing flow must have exactly these two required, unconfigured executions
at the top level, in this order. Empty, alternative, nested or custom-configured
flows require manual reconciliation; the tool never repairs them in place.
It also rejects preexisting selected broker aliases rather than overwriting another
provider's secrets or changing its policy. It validates
the entire proposed selection before any mutation, reads back the bounded provider
list after creation and fails explicitly on a partial outcome. Partial
creation leaves providers disabled for secure operator reconciliation. A
partially created flow is also left for reconciliation before another attempt.
No mutation runs when mandatory inputs are missing or invalid.

Supply these values as secret environment settings from the owning deployment
environment, **not** committed files, shell arguments or CI TEST fixtures:
`KEYCLOAK_ADMIN_BASE_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_ADMIN_ACCESS_TOKEN` and `KEYCLOAK_FIRST_BROKER_FLOW`, plus each
selected provider's `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`,
`GITLAB_OAUTH_CLIENT_ID` / `GITLAB_OAUTH_CLIENT_SECRET`, or
`GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` pair.
Use `pnpm broker:provision` with the pinned Node runtime. The admin URL
requires HTTPS. Test-only loopback HTTP is available to the imported module's
explicit test configuration, never to the operator CLI.

`KEYCLOAK_BROKERS` is an optional comma-separated selection from exactly
`github,gitlab,google`. Omission retains `github,gitlab`; empty, duplicate or
unknown selectors are rejected. For an existing realm, set
`KEYCLOAK_BROKERS=google` to add only Google with its own credential pair. Existing
GitHub/GitLab instances are retained and their secrets are not required for this
selection. The imported module likewise selects only the aliases explicitly
present in its `credentials` object. Selected existing aliases still stop the
operation for manual reconciliation.

Use `KEYCLOAK_FIRST_BROKER_FLOW=identity-first-broker-no-link` for the maintained
flow. GitHub uses JSON token responses and the built-in `user:email` default;
GitLab.com uses `read_user openid`. GitHub App permissions come from its
registration, not from the OAuth scope string. Reuse the existing Review Router
GitHub App's OAuth **client ID and client secret**, not its numeric App ID,
installation token or signing key. Preserve the existing Review Router callback
and add the exact Keycloak `/realms/<realm>/broker/github/endpoint` callback.
The App needs the admitted `Email addresses: read` user permission for accounts
whose public profile omits email. No new GitHub App or repository permission is
part of this increment. See the pinned
[Keycloak GitHub adapter](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/social/github/GitHubIdentityProvider.java),
[GitHub callback rules](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url)
and [email endpoint permissions](https://docs.github.com/en/rest/users/emails).

Google uses exactly `openid email profile`, issuer
`https://accounts.google.com`, explicit signature validation through its fixed
JWKS URL, and `offlineAccess=false`. `brokerProviderSettings()` shares these
non-secret settings with owned TEST realm imports. Use a Google OAuth web client
whose registered redirect URI is the exact public Keycloak
`/realms/<realm>/broker/google/endpoint`; a product callback is not that broker
callback. The pinned [Google provider](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/social/google/GoogleIdentityProvider.java)
fixes the authorization, token, userinfo and JWKS endpoints. Its
[OIDC configuration](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/broker/oidc/OIDCIdentityProviderConfig.java)
requires the explicit signature-validation flag; this provisioner verifies its
stored value. A Google-verified email still cannot link an existing account.
No Google API access, offline token, Workspace domain ownership or organization
membership is implied by this login. Client-secret creation and storage belong
to the later authorized deployment step, not this source/fixture qualification.

After reviewing each actual Keycloak provider config, the custom first-broker
flow, native redirect/callback, immutable provider identifiers and the account
linking policy, qualify each selected GitHub App, GitLab.com or Google OAuth application independently
before enabling each provider. Verify the correct broker callback URI in each
provider's OAuth app; never infer consent or repository permissions from login.
The command intentionally has **no enable switch**, no automatic account
linking by email and no provider update/delete operation. Mock-admin unit tests
prove request shape and fail-closed behavior; they do not qualify Keycloak
Admin REST behavior, real social login, MFA or production rollout.

## Native Keycloak broker qualification with controlled OAuth peers

The separate native optional TEST profile (`IDENTITY_TEST_NATIVE_BROKER_ADMIN=true`)
uses a disposable master-realm bootstrap service account created by the
Keycloak launcher on fresh `keycloak_test` PostgreSQL. It installs the actual
supported first-broker flow, creates GitHub/GitLab disabled through Admin REST,
then adds Google alone to the same realm. It verifies stored state and rejects
replay of each selection. Each provider is then enabled only in
that disposable realm to test first login, repeat login after provider-name
and email changes, email collision refusal and consent cancellation. Google's
case also requires actual JWKS retrieval and rejects a bad ID-token signature
before profile retrieval or a product callback. Actual Keycloak
performs token/profile requests and returns product authorization codes;
code/PKCE exchange and userinfo establish the stable realm subject. Providers
are restored to disabled state before the remaining native checks. The ordinary native
provider and GetTok suites still execute and prove their own login boundaries.
The runner prints only coarse status and cannot publish admin access tokens.

The Google case also requires a fresh, previously absent user to complete
Keycloak's real Verify Email action with `trustEmail=false`. A bounded loopback
SMTP fixture captures one message in memory. Before opening its signed link,
the user remains unverified, has no provider session and receives no product
callback. The original browser session follows that link; actual code/PKCE
exchange and userinfo must then report the same subject and verified email.
Replaying the code is rejected, and reopening the email cannot issue another
callback. The test restores realm mail settings and closes its SMTP clients;
neither an admin verified-flag write nor an upstream verified claim can satisfy
the case. The existing native job must pass on the changed source before this
case is qualified. This controlled-mail check does not qualify production SMTP,
real mailbox delivery or real Google enrollment.

`tools/keycloak-social-fixture.ts` supplies bounded local OAuth peers. GitHub
uses the built-in adapter's TEST `baseUrl`/`apiUrl` settings. GitLab's adapter
keeps its fixed GitLab.com URLs; an exact `gitlab.com:443` CONNECT peer tunnels
only to its own loopback TLS server. Google uses the same bounded transport for
exactly `oauth2.googleapis.com:443`, `openidconnect.googleapis.com:443` and
`www.googleapis.com:443`. Each peer has a fresh public certificate passed through
`KC_TRUSTSTORE_PATHS`; hostname verification stays enabled and the host truststore
is unchanged. No peer forwards to external network destinations.
`keycloakBrokerFixtureEnvironment({gitlab,google})` joins both exact certificate
and proxy-mapping lists; assigning one peer's settings over the other's would
lose coverage. Browser qualification maps only the exact GitLab or Google
authorization GET to its corresponding local fixture. The launcher owns
startup, teardown and removal of the ephemeral private key and certificate.
OpenSSL is required for this disposable TLS peer.

This proves the pinned built-in broker, supported flow and local protocol
integration against controlled peers. It does not qualify real GitHub/GitLab/Google
consent, registered external callback delivery, production activation,
organizational proof or the central authority's independent-factor profile.
Real-provider readiness still needs the authorized existing application
credentials and test accounts; fixture results cannot satisfy that gate.

## Explicit self-linking with the native Account Console

| Boundary                  | Source-owned configuration                                                              |
| ------------------------- | --------------------------------------------------------------------------------------- |
| Browser client            | Existing `account-console`, public code/S256, exact native callbacks, empty web origins |
| Default / optional scopes | Existing `basic` only / none                                                            |
| Effective account roles   | Exactly `view-profile` and `manage-account-links`                                       |
| Token mapper              | Client-owned `self-account-roles`, access token and introspection only                  |
| Freshness / lifetime      | Preserve native `idp_link` default 300 seconds and realm access lifetime 300 seconds    |
| Other authority           | Account client, user roles, required actions and Identity RPC registry unchanged        |

`account-console-profile.json` owns this narrow native profile.
`applyAccountConsoleProfile()` accepts the owning caller's authenticated,
realm-bound Admin transport. It accepts a complete stock console or verifies a
complete desired state without writes; unknown or partially applied state needs
operator reconciliation. It removes the broad composite before granting the two
selected roles and uses four dedicated subresource operations. A live caller must
own durable once-only intent, protected credentials, trusted transport and
response-loss reconciliation before invoking it. This source does not activate
production account management or grant account-console access to Identity RPC.

For an existing Google owner, sign out of the realm and complete fresh Google
login immediately before selecting native **Linked accounts > Link** for GitHub.
Keep the unchanged 300-second action freshness contract. Native confirmation
precedes GitHub OAuth proof; matching email alone still follows the first-broker
collision refusal. One account can have one binding per provider alias. Never
create a federation link through Admin REST or merge owners by matching email.

The console's access token can read the owner's profile and linked providers.
Native REST unlink and credential deletion require `manage-account` and remain
outside this tested token ceiling. Other enabled native credential AIAs own
separate contracts, and the unchanged `account` client includes its own roles in
model scope. This profile is therefore not a global link-only sandbox or an
independent-continuity/recovery mechanism. Native linking checks Keycloak's owner
and role rules; it does not enforce additional Identity lifecycle restrictions.
Do not infer stronger historical ownership from a newly linked provider.

The `native-gettok` job uses a declared development Playwright SDK matching the
consumer's exact pin, reuses its installed Chromium and exercises the actual shipped
Account Console/keycloak-js, with the existing disposable OAuth peers. It requires
same-email ordinary GitHub collision, fresh previously mail-verified Google owner
proof, native confirmation cancel without a link, explicit GitHub confirmation,
unchanged subject with both bindings, exact token role/audience ceiling and 403
for native unlink/credential deletion.

For controlled Google, the native broker GET retains its browser-context cookies
and its exact Google redirect becomes a separate owned-page navigation, because
Chromium routing covers the initial request rather than redirect hops. The harness
then follows the peer's actual validated callback once in that same context after
an inert upstream document; Keycloak's provider exchange and bundled SDK grant
remain real. This does not qualify
real Google's redirect delivery. The bundled SDK and pinned upstream source
own state/nonce/S256 behavior; this fixture does not claim a new adversarial
protocol matrix. Browser failure output contains bounded phases, status codes,
error classes and counters; tokens and action URLs remain private. Source
assertions are not executed native evidence until
that exact-head job succeeds. Real GitHub/Google consent and the same central and
GetTok local owner after linking require their separate actual acceptance.

Pinned owners: [native Link UI](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/js/apps/account-ui/src/account-security/AccountRow.tsx),
[confirmation AIA](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/broker/provider/IdpLinkAction.java),
[linked-account REST roles](https://github.com/keycloak/keycloak/blob/e514445f9dcdabc5bdcf67cab56c1e49655de067/services/src/main/java/org/keycloak/services/resources/account/LinkedAccountsResource.java)
and [bundled SDK protocol handling](https://github.com/keycloak/keycloak-js/blob/176bccb99c61350108c908f440ae4d84d45456c9/lib/keycloak.js).
The deprecated legacy hash/nonce linking endpoint remains disabled.
