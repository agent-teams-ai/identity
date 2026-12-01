# Google sign-in: Agent Teams AI handoff

Observed 2026-12-01. This continues the authorized Google increment in
[the plan](../plans/identity-service-implementation-plan.md),
[Identity #14](https://github.com/agent-teams-ai/identity/pull/14),
[Review Router #1047](https://github.com/777genius/review-router-ai/pull/1047) and
[GetTok #6](https://github.com/get-tok/get-tok/pull/6).
Read current exact-head evidence; earlier GitHub/GitLab results do not qualify Google.

## Actual external state

- Google Cloud's displayed first-use terms were accepted in the owner's Chrome
  session after explicit confirmation. No paid trial or billing was enabled;
  no project, OAuth client or secret was created.
- Cloud Identity Free signup contains `Agent Teams AI` and the owner-confirmed
  2–9 employee range. It is waiting for the administrator's first and last name.
  No organization or administrator account was registered.
- Search Console showed its add-site welcome page. Domain ownership, brand
  verification, publication and real Google login remain unqualified.
- The production Keycloak issuer and realm were not established. Do not invent
  a callback hostname. The user deferred secret installation to another agent.

## Verified brand inputs

| Field           | Value                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| Display name    | `Agent Teams AI`                                                                                          |
| Homepage        | `https://agentteams.live/`                                                                                |
| Existing logo   | `https://agentteams.live/logo-192.png`                                                                    |
| Homepage domain | `agentteams.live`                                                                                         |
| Audience        | External                                                                                                  |
| Login scopes    | `openid email profile`                                                                                    |
| Contact email   | Select an owner-controlled, monitored address from the actual console; no branded mailbox is established. |
| Privacy policy  | A shared Identity/OAuth policy remains to be published and linked from the homepage.                      |
| Terms URL       | No dedicated published URL was found; do not fabricate one.                                               |

The [live site](https://agentteams.live/) and
[old frontend landing source](https://github.com/777genius/agent-teams-ai/tree/6ba1704ee7f1e53c03639ed09fa8e48e2f697607/landing)
identify the brand. The logo is `landing/public/logo-192.png`.
The existing [Privacy and Local Data guide](https://docs.agentteams.live/reference/privacy-local-data)
is desktop documentation, not a published shared-account privacy policy.

## Complete organization and branding

1. Reuse the accepted Google Cloud first-use terms in the same owner session;
   do not request that approval again. A materially different legal agreement
   still needs action-time confirmation. No paid trial or billing is authorized.
2. For the requested organization, use
   [Cloud Identity Free](https://workspace.google.com/gcpidentity/signup?sku=identitybasic)
   with `agentteams.live`. Retain the owner-confirmed 2–9 employee range and
   obtain the required administrator contact name without guessing it.
   The owner must enter the new administrator credential through secure browser
   handoff. Verify the domain through its authorized operator and check for an
   existing organization before creating another. A Gmail display name or OAuth
   app name is not a Cloud organization.
3. Create/select an owner-controlled central sign-in project under the verified
   organization. Record its actual project ID and organization resource. Configure
   Google Auth Platform Branding and External audience with the inputs above.
4. Publish a truthful, public privacy policy on the homepage domain and link it
   from both the homepage and Branding form. Cover actual Google data access,
   purpose, storage, sharing and deletion. Confirm operator/contact and retention
   facts before publication; do not invent legal identity or promises.
5. Verify all actual registrable domains used by the homepage, policy and
   callback through Search Console. Preserve existing owners' records.
6. Use **Verify Branding**, record the actual review result and publish only
   after readiness. Public name/logo display needs brand verification even for
   authentication-only scopes. A created challenge is not verification success.

Cloud Identity Free does not provide a Gmail mailbox; arrange an existing mail
or forwarding route for administrator notifications. Terms of service are
optional in Google's branding guide; privacy-policy publication is separate.
Sources: [organization setup](https://docs.cloud.google.com/resource-manager/docs/creating-managing-organization),
[Cloud Identity setup](https://docs.cloud.google.com/identity/docs/how-to/set-up-cloud-identity-admin),
[brand verification](https://developers.google.com/identity/verification/authentication-verification),
[homepage requirements](https://support.google.com/cloud/answer/13807376).

## Where the deployment agent gets credentials

Keycloak is the Google OAuth client. In the actual project, open **Google Auth
Platform > Clients** and create a **Web application** client when the approved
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

Enable only the approved environment after review. Exercise actual Google
first/repeat login, stable subject/local owner, cancellation and conflict refusal,
then shared-session/lifecycle behavior and absence of new SCM permissions.
Record source/native tests, real Google consent/callback, brand publication and
environment activation separately. A merge or controlled peer does not prove
external acceptance. This handoff contains no secrets and performs no activation.
