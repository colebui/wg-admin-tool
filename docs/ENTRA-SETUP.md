# Connecting Microsoft Entra ID

This walks through setting up a test tenant so the console uses real single sign-on
(OIDC) and real provisioning (SCIM). Budget about 30 minutes. Nothing here costs money
if you use the free tier plus the Entra ID P1 trial.

You need two things in Entra:

1. an **app registration** for sign-in (OIDC), and
2. an **enterprise application** with provisioning turned on (SCIM).

In Entra, creating an app registration also creates a matching enterprise application,
so both live under the same app.

---

## 0. Get a tenant

- Any Microsoft Entra tenant works. The quickest free one comes with an
  [Azure free account](https://azure.microsoft.com/free/) (it includes an Entra ID Free tenant).
- **Licensing:** sign-in (OIDC) and user provisioning work on Entra ID Free.
  **Assigning *groups* to an enterprise app needs Entra ID P1 or P2.** Start the free
  P1 trial (Entra admin center → Billing → Licenses → All products → Try / buy) if you
  want to show group-based roles, which is the best part of the demo. Without P1, assign
  users one by one and give them roles in the console instead.
- Create a few test users (Entra admin center → Users → New user), for example
  `owner.demo@…`, `editor.demo@…`, `viewer.demo@…`, and three security groups:
  `WG-Console-Owners`, `WG-Console-Editors`, `WG-Console-Viewers`.

## 1. App registration (sign-in)

Entra admin center → **Applications → App registrations → New registration**

| Field | Value |
|---|---|
| Name | `World Guide Admin` |
| Supported account types | *Accounts in this organizational directory only* (single tenant) |
| Redirect URI | Platform **Web**, `http://localhost:3000/auth/callback` (add your deployed URL later) |

Then:

1. **Overview**: copy *Directory (tenant) ID* → `ENTRA_TENANT_ID` and *Application (client) ID* → `ENTRA_CLIENT_ID`.
2. **Certificates & secrets → New client secret**: copy the **Value** (not the Secret ID) → `ENTRA_CLIENT_SECRET`. Note its expiry date.
3. No optional claims are needed. The console identifies people by `tid` + `oid`, and on the first sign-in matches them by `preferred_username` (the UPN). It never trusts the `email` claim: in Entra that is the user's mail attribute, which can be set to any address, so trusting it lets one account pass as another ("nOAuth").
4. **API permissions**: the default `User.Read` is enough. The console only uses the ID token.

Put the values in `.env` and restart:

```bash
ENTRA_TENANT_ID=00000000-0000-0000-0000-000000000000
ENTRA_CLIENT_ID=00000000-0000-0000-0000-000000000000
ENTRA_CLIENT_SECRET=...
BOOTSTRAP_OWNER_EMAILS=you@yourtenant.onmicrosoft.com
```

`BOOTSTRAP_OWNER_EMAILS` is the break-glass owner: that person becomes an owner on first
sign-in even before SCIM has run. List the sign-in name (UPN) exactly as Microsoft shows it, not a
mail alias. For a personal Microsoft account invited as a guest, that is its own email address. Everyone else must be provisioned (or `ALLOW_JIT_SIGNIN=true`).

**Test it:** open the console, click **Sign in with Microsoft**, sign in as the bootstrap
owner. The audit log shows `auth.login` with `method: entra_oidc` and the account is linked
to its Entra object id.

### What the sign-in does

- Authorization code flow with **PKCE (S256)**, `state` and `nonce`, stored in a signed,
  10-minute, http-only cookie scoped to `/auth`.
- The ID token's signature, issuer (`https://login.microsoftonline.com/<tenant>/v2.0`),
  audience, expiry and nonce are validated by `openid-client`, and the `tid` claim must
  equal `ENTRA_TENANT_ID`.
- The admin is matched by `tid:oid`, then by SCIM `externalId == oid`, then by the UPN against `userName`/email.
  Once linked, an account can't be taken over by another Entra user with the same email.

## 2. Enterprise application (provisioning)

Entra's provisioning service calls the console over the internet, so the console needs a
**public HTTPS URL**. Either deploy it, or for a demo run a tunnel to your laptop:

```bash
# pick one
cloudflared tunnel --url http://localhost:3000
ngrok http 3000
```

Set `APP_URL` to that HTTPS URL (and add `<APP_URL>/auth/callback` as a redirect URI in
the app registration).

Now create a SCIM token: sign in as an owner → **Settings → SCIM provisioning → New SCIM
token**. Copy it; it's shown once.

Entra admin center → **Enterprise applications → World Guide Admin → Provisioning**

| Field | Value |
|---|---|
| Provisioning Mode | Automatic |
| Tenant URL | `<APP_URL>/scim/v2?aadOptscim062020` |
| Secret Token | the token from the console |

Click **Test Connection** (it should succeed), then **Save**.

The `?aadOptscim062020` flag makes Entra send SCIM-compliant PATCH requests (real booleans,
lowercase ops). The console accepts both forms, so it also works without the flag.

### Attribute mappings

Open **Mappings → Provision Microsoft Entra ID Users** and make sure these exist
(they're mostly defaults):

| Entra attribute | SCIM attribute | Notes |
|---|---|---|
| `userPrincipalName` | `userName` | Matching attribute, precedence 1 |
| `Switch([IsSoftDeleted], , "False", "True", "True", "False")` | `active` | Default; drives deactivation |
| `displayName` | `displayName` | |
| `mail` | `emails[type eq "work"].value` | |
| `givenName` | `name.givenName` | |
| `surname` | `name.familyName` | |
| `jobTitle` | `title` | |
| **`objectId`** | **`externalId`** | **Change this** from the default `mailNickname`. It lets the first sign-in link to the provisioned account even if the UPN changes. |

Delete mappings the console doesn't store (phone numbers, address, enterprise extension)
or leave them; unknown attributes are ignored and listed in the audit entry.

**Provision Microsoft Entra ID Groups**: leave enabled with `displayName → displayName`,
`objectId → externalId`, `members → members`.

### Assign people and groups

**Users and groups → Add user/group**: add the three groups (needs P1) or individual users.
Set **Scope** (Provisioning → Settings) to *Sync only assigned users and groups*.

Start provisioning (**Provisioning → Start provisioning**). The first cycle starts within a
few minutes; use **Provision on demand** to push one user or group immediately while recording.

## 3. Map groups to roles

After the first cycle, the groups appear on **Admins & roles → Entra groups → console roles**.
As an owner, set:

| Group | Role |
|---|---|
| WG-Console-Owners | Owner |
| WG-Console-Editors | Editor |
| WG-Console-Viewers | Viewer |

A person's role is the highest of their direct role and all their mapped groups. Every
change is in the audit log (`group.role.update`, `admin.role.update`).

## 4. Things to try on camera

- **Joiner:** add a user to `WG-Console-Editors` in Entra → Provision on demand → they appear in
  the console with the Editor badge and can sign in.
- **Mover:** move them to `WG-Console-Viewers` → their next request is viewer-only and their
  privacy switch locks on.
- **Leaver:** block sign-in or remove them from the app → Entra sends `active: false` → the console
  deletes their sessions immediately (`scim.user.deactivate`), mid-session.
- **Least privilege:** as a viewer, open `/audit` → "You don't have access", and an
  `access.denied` row appears for owners.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `AADSTS50011` redirect URI mismatch | The redirect URI in the app registration must equal `<APP_URL>/auth/callback` exactly. |
| Sign-in returns "hasn't been provisioned" | SCIM hasn't created the user yet, or the UPN/externalId doesn't match. Run *Provision on demand*, or add yourself to `BOOTSTRAP_OWNER_EMAILS`. |
| Sign-in returns "none of your groups grant a role" | The user exists but has no direct role and no mapped group. Map their group on the Admins page. |
| Test Connection fails with 401 | Wrong or revoked token. Create a new one in Settings. |
| Test Connection can't reach the URL | `APP_URL` isn't public HTTPS, or the tunnel stopped. |
| Provisioning logs show `invalidFilter` | Entra filtered on an attribute the console doesn't index. Remove that mapping's *matching* flag. |
| Groups aren't provisioned | Groups must be *assigned* to the app (P1), and the group mapping must be enabled. |

Microsoft's reference: [SCIM provisioning in Microsoft Entra ID](https://learn.microsoft.com/entra/identity/app-provisioning/enable-scim-api).
