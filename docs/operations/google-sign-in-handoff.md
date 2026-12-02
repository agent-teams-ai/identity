# Google sign-in: Agent Teams AI handoff

Observed 2026-12-02, Europe/Kiev. This continues the authorized Google increment in
[the plan](../plans/identity-service-implementation-plan.md),
[Identity #14](https://github.com/agent-teams-ai/identity/pull/14),
[Review Router #1047](https://github.com/777genius/review-router-ai/pull/1047) and
[GetTok #6](https://github.com/get-tok/get-tok/pull/6).
Read current exact-head evidence; earlier GitHub/GitLab results do not qualify Google.

## Actual external state

- Google Cloud's displayed first-use terms were accepted in the owner's Chrome
  session after explicit confirmation. The Google API Services User Data Policy
  was also accepted under the owner's approval covering applicable API terms.
  Do not request these completed approvals again. No paid trial or billing was
  enabled.
- The owner selected the existing `quantjumppro@gmail.com` account for OAuth
  setup after reporting a browser account limit when signing in to the newly
  registered `admin@agentteams.live`. The administrator registration and Cloud
  Identity organization have not been independently verified. Do not repeat
  that registration or make it a prerequisite for this OAuth project.
- The **Agent Teams AI** project was created under the selected Gmail account,
  with **No organization** as its parent: project ID `agent-teams-ai-auth`,
  project number `338296141568`.
- Google Auth Platform confirmed **OAuth configuration created!** The setup
  selected External audience; the saved Branding page shows Agent Teams AI and
  `quantjumppro@gmail.com` for support and developer contact. The initial OAuth
  configuration exists; brand verification has not been completed.
- Branding now confirms the saved homepage `https://agentteams.live/` and
  authorized domain `agentteams.live`: Save is disabled and the UI displayed
  **Branding changes saved**. The official logo has not been uploaded.
- Console Data Access now contains exactly `openid`,
  `https://www.googleapis.com/auth/userinfo.email` and
  `https://www.googleapis.com/auth/userinfo.profile`. These basic scopes were
  saved; sensitive and restricted scope lists are empty. Keycloak's intended
  broker scope string remains `openid email profile`.
- Audience is **External**, publishing status is **Testing**, and there are
  **0 test users**. **Publish app** is disabled with a requirement to complete
  Branding. This is not brand verification or publication.
- The original Chrome connection is restored and the existing project is
  accessible. Logo upload still needs a local copy of the official image; the
  attempted media download did not supply a file path. Do not repeat that failed
  download path or open `chrome://downloads`, which the Browser URL policy
  denied. No new Google account or organization is needed.
- Search Console has a pending `agentteams.live` domain property and supplies
  its DNS TXT verification challenge. The Spaceship UI is logged out; access to
  the domain's DNS management has not been established. No DNS record was changed
  and Google has not confirmed ownership. Brand verification, publication and
  real Google login remain unqualified. No OAuth client or secret was created.
- Public DNS readback still delegates the domain to `launch1.spaceship.net`
  and `launch2.spaceship.net`. The single observed TXT record is not a Google
  verification record; the current Search Console challenge is absent. This
  does not establish access to the registrar or its DNS-management account.
- The production Keycloak issuer and realm were not established. Do not invent
  a callback hostname. The user deferred secret installation to another agent.

## Brand inputs and intended configuration

| Field           | Value                                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display name    | `Agent Teams AI`                                                                                                                                          |
| Homepage        | `https://agentteams.live/`                                                                                                                                |
| Existing logo   | `https://agentteams.live/logo-192.png`                                                                                                                    |
| Homepage domain | `agentteams.live`                                                                                                                                         |
| Audience        | External; Testing; 0 test users.                                                                                                                          |
| Saved scopes    | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/userinfo.profile`; no sensitive or restricted scopes.        |
| Broker scopes   | `openid email profile`; deployment configuration remains pending.                                                                                         |
| Contact email   | `quantjumppro@gmail.com`, the existing account selected by the owner and offered by Google.                                                               |
| Privacy policy  | [Website Draft PR #1328](https://github.com/777genius/agent-teams-ai/pull/1328) prepares a prelaunch notice; final policy and publication remain pending. |
| Terms URL       | No dedicated published URL was found; do not fabricate one.                                                                                               |

The [live site](https://agentteams.live/) and
[old frontend landing source](https://github.com/777genius/agent-teams-ai/tree/6ba1704ee7f1e53c03639ed09fa8e48e2f697607/landing)
identify the brand. The logo is `landing/public/logo-192.png`.
The existing [Privacy and Local Data guide](https://docs.agentteams.live/reference/privacy-local-data)
is desktop documentation, not a published shared-account privacy policy.
[Website Draft PR #1328](https://github.com/777genius/agent-teams-ai/pull/1328),
at `f51e336121c47e98e961a00beceea390cba212c7`, prepares the English
`/privacy` page, homepage/footer links, desktop-auth clarification, prerender
and sitemap entry. It remains a draft pending actual processing and
retention/removal decisions; it has not been merged or published and is not
ready for final Google verification. Public `/privacy`, `/privacy-policy`,
`/terms` and `/refund-policy` reads returned 404 at this observation.
The [project owner declaration](https://github.com/777genius/agent-teams-ai/blob/main/.github/CLA.md)
already publishes the selected Gmail address. The README also publishes
`iliya@agentteams.live` as a partnership contact; receipt of mail at that address
has not been tested. A new mailbox is not a prerequisite for the selected setup.

## Complete branding and domain verification

1. Reuse the accepted Google Cloud first-use terms and Google API Services User
   Data Policy in the same owner session; do not request these approvals again.
   A materially different legal agreement still needs action-time confirmation.
   No paid trial or billing is authorized.
2. Reuse the [existing project](https://console.cloud.google.com/home/dashboard?project=agent-teams-ai-auth)
   under `quantjumppro@gmail.com` in the restored Chrome session; do not create
   another project or require a Cloud Identity login. Open the existing
   [Google Auth Platform configuration](https://console.cloud.google.com/auth/overview?project=agent-teams-ai-auth).
3. Preserve the saved homepage, domain and contact fields in
   [Branding](https://console.cloud.google.com/auth/branding?project=agent-teams-ai-auth)
   and the three saved basic scopes in
   [Data Access](https://console.cloud.google.com/auth/scopes?project=agent-teams-ai-auth).
   Upload the existing official logo when its local file is available. Keep
   External audience in Testing until the intended environment and its users
   are ready. Organization membership and OAuth brand verification are separate
   settings.
4. Finalize the prepared [website draft](https://github.com/777genius/agent-teams-ai/pull/1328)
   with the actual operating facts before publication. Publish a truthful shared
   sign-in privacy policy on the homepage domain and link it from both the
   homepage and Branding form. Cover actual
   Google data access, purpose, storage, sharing and removal. The existing
   project-owner contact above is available; the remaining facts are the chosen
   shared-auth hosting/processors and its actual retention/removal practice,
   including retained closure records, logs and backups. Account closure is not
   a claim of erasure. Do not invent legal identity, hosting facts or deadlines.
   Use the existing landing layout and
   [canonical static deployment route](https://github.com/777genius/platform-infra/blob/main/docs/runbooks/agent-teams-static-deploy.md).
   A merged page or GitHub Pages mirror does not prove publication on the
   canonical domain; inspect the live policy and its homepage link.
5. In [Search Console](https://search.google.com/search-console), select the
   pending `agentteams.live` domain property under the same Gmail account and
   copy its actual DNS TXT challenge. Its authorized DNS operator must add that
   record without replacing existing TXT/MX records. After DNS propagation,
   confirm ownership through Google and record the observed result. Repeat only
   for additional registrable domains actually used by the policy or callback.
6. Complete the outstanding Branding inputs, then use **Verify Branding** and
   record the actual review result. **Publish app** is currently disabled until
   Branding is complete; publish only after readiness. Public name/logo display
   needs brand verification even for authentication-only scopes. A created
   challenge is not verification success.

If organization management is resumed later, first inspect the owner's existing
`admin@agentteams.live` account and domain registration. The contact name is
already supplied as Ilya Zelen, and the employee range is 2–9; neither needs to
be requested again. Cloud Identity Free does not provide a Gmail mailbox, so its
administrator needs an existing mail or forwarding route for notifications.
This optional organization setup does not gate external Google sign-in.
Terms of service are optional in Google's branding guide; privacy-policy
publication is separate.
Sources: [organization setup](https://docs.cloud.google.com/resource-manager/docs/creating-managing-organization),
[project creation without an organization](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects),
[Cloud Identity setup](https://docs.cloud.google.com/identity/docs/how-to/set-up-cloud-identity-admin),
[brand verification](https://developers.google.com/identity/verification/authentication-verification),
[homepage requirements](https://support.google.com/cloud/answer/13807376).

## Where the deployment agent gets credentials

Keycloak is the Google OAuth client. In project `agent-teams-ai-auth`, open
[Google Auth Platform > Clients](https://console.cloud.google.com/auth/clients?project=agent-teams-ai-auth)
and create a **Web application** client when the approved
secret destination is ready. Obtain the client ID and newly issued secret there;
transfer the secret directly to that protected destination. Never put it in Git,
PRs, chat, shell history, frontend variables or qualification artifacts.

**Google shows the full client secret only at creation.** Later the console
shows only its final characters. Do not create a secret now and assume another
agent can retrieve it later. For an existing client, consult its authorized
secret destination first; use the documented rotation route only when needed,
preserving a live secret until its replacement is validated.
See [Manage OAuth Clients](https://support.google.com/cloud/answer/15549257).

Copy the exact Google broker Redirect URI from deployed Keycloak. Its shape is
`<exact-keycloak-issuer>/broker/google/endpoint`, where the verified issuer ends
in `/realms/<realm>`. This is not an approved deployment URL. Match HTTPS host,
context path, realm and trailing slash exactly; verify the callback's registrable
domain. Do not use a guessed `auth` subdomain, wildcard or consumer callback.
This server-broker flow needs no speculative JavaScript origin or API key.
See [Google OIDC setup](https://developers.google.com/identity/openid-connect/openid-connect).

## Install and qualify

Follow [the broker guide](../../deploy/keycloak/README.md) using the pinned runtime:

| Input                                       | Owning source                                               |
| ------------------------------------------- | ----------------------------------------------------------- |
| `KEYCLOAK_BROKERS=google`                   | Additive selection; retain existing GitHub/GitLab resources |
| `GOOGLE_OAUTH_CLIENT_ID`                    | Selected Google Web application client                      |
| `GOOGLE_OAUTH_CLIENT_SECRET`                | Protected destination, captured at creation                 |
| `KEYCLOAK_ADMIN_BASE_URL`, `KEYCLOAK_REALM` | Verified deployment inventory                               |
| `KEYCLOAK_ADMIN_ACCESS_TOKEN`               | Authorized operator's bounded admin credential              |
| `KEYCLOAK_FIRST_BROKER_FLOW`                | `identity-first-broker-no-link`                             |

Run `pnpm broker:provision` using protected environment injection. Inspect the
disabled built-in Google provider: minimal scopes, issuer/JWKS validation,
no offline access or upstream token storage, supported no-link flow. An existing
Google alias needs operator reconciliation rather than silent overwrite.

### Central email verification

GetTok's strict registration also requires a verified central email. Preserve
`trustEmail=false`: configure the deployed Keycloak mail transport and its
appropriate Verify Email required action, then qualify a fresh real registration
whose issued identity reports `email_verified=true`. The native Google broker
case now requires a fresh user to complete the real Keycloak action through a
bounded local SMTP fixture, with no callback before verification and the same
verified subject afterward. Its changed-source native job must pass before
qualification; this does not prove production transport or real mailbox delivery.
The joint GitHub/Google
fixture explicitly starts with an existing verified authority account and empty
product databases; it proves cross-product registration and SSO, not mailbox
verification or first-ever upstream enrollment. Do not manually flip a verified
flag to claim that external onboarding passed.
See Keycloak's [realm email configuration](https://www.keycloak.org/docs/latest/server_admin/index.html#_email)
and Verify Email required-action guidance, checked against the pinned broker
version before applying any settings.

### External acceptance

Enable only the approved environment after review. Exercise actual Google
first/repeat login, stable subject/local owner, cancellation and conflict refusal,
then shared-session/lifecycle behavior and absence of new SCM permissions.
Record source/native tests, real Google consent/callback, brand publication and
environment activation separately. A merge or controlled peer does not prove
external acceptance. This handoff contains no secrets and performs no activation.
