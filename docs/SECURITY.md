# Security notes

What the console protects, how, and what's left for a production deployment.

## Authentication

| Control | Implementation |
|---|---|
| SSO | Entra ID OIDC, authorization code + PKCE (S256), `state`, `nonce`, single-tenant issuer, `tid` check |
| Account linking | `tid:oid` subject stored on first sign-in; later sign-ins match the subject only, so a second Entra user with the same email can't take over the account |
| No email-claim trust | The token's `email` claim is never used: first-time matching and `BOOTSTRAP_OWNER_EMAILS` use the UPN (`preferred_username`), which must be on a tenant-verified domain. Blocks the "nOAuth" Microsoft email spoof |
| Provisioning gate | Only SCIM-provisioned admins (or `BOOTSTRAP_OWNER_EMAILS`) can sign in, unless `ALLOW_JIT_SIGNIN=true` |
| Sessions | 256-bit random token in an http-only, SameSite=Lax cookie (`Secure` on HTTPS); only its SHA-256 is stored; 12h absolute, 1h idle |
| Revocation | SCIM deactivation, role removal and "Sign out everywhere" delete sessions; every request re-checks active + role |
| Demo login | Needs no password, so `DEMO_LOGIN=true` isn't enough: the database must also have been filled by the demo seed, which leaves a mark. A sync refuses a database with that mark, so real data never gets into one that opens without a password |

## Authorization

- One permission matrix (`src/lib/rbac.ts`); every page, server action and route handler calls
  `requirePagePermission` / `requirePermission` / `session.can` with a named permission.
- UI hides what you can't do, but the server is the enforcement point. Denials are audited.
- E2E tests check that a viewer can't open the audit log and sees masked data only, on every page.
- Hiding an event from the app is an editor's right (`events:write`). It is audited here and in World
  Guide's own log, with the reason, and can be taken back.
- **The last owner.** The Admins page refuses to remove them. SCIM doesn't, on purpose: when Entra says
  someone has left, they are out, whatever their role was. To get back in, put another account from your
  tenant in `BOOTSTRAP_OWNER_EMAILS`. It becomes an owner on its next sign-in.

## Privacy mode

- On by default for every new session. Viewers can't turn it off; `FORCE_PRIVACY_MODE=true`
  locks it on for everyone (use while recording).
- Masking runs on the server, so masked names and emails are never in the HTML, RSC payload, CSV export
  or audit detail views. The e2e tests open every page as an owner, both logs, the export and the search,
  and look for anyone's name, address or id.
- Texts the console didn't write itself, such as an error from the backend, a step of a request or a message
  from Microsoft, are searched for email and network addresses, for the ids of people and places, and for the
  title of a Wikipedia article in an address, which names a place too. Those are masked, the rest stays
  readable. Anything that looks like one of Microsoft's ids counts as a person's, so the id of a request and
  the Trace ID in Microsoft's messages are shortened too. Nothing can tell a name from other words, so the
  console never puts one into such a text. What an admin types as a reason can hold one: for a trial reset it
  is masked whole.
- What gives how many points in the risk score is masked as well, on every page and in World Guide's log. In a
  recording it would tell everyone how to stay below them. The scores and the reasons stay readable, and so do the
  points of the demo, which are made up.
- While masked, a search for users matches uids only, and a search of the audit log leaves names out:
  finding a name would confirm who uses the app.
- The search panel sends what people type in the body of the request, because addresses end up in logs. The
  searches on Users and Audit are in the address, so that a view can be linked, paged and exported.
- An audit entry's hash covers the names in it, so each entry also has a random part in its hash that is
  never shown. Without it, trying out names until one gives the hash on the page would undo the masking.
  Entries from before there was one show *** instead of their hash.
- Turning privacy off, viewing an individual user or trace, and exporting are all audited. Links to
  users and traces are never fetched ahead of a click, so pointing at a name isn't logged as looking at it.
- Turning privacy mode on also throws away the pages the browser had kept. This tab draws its page again.
  Other tabs of the console go blank and load again, and so does a page that Back brings out of the
  browser's own memory.
- Links to a user hold the random id Firebase gave the account, so it can be read in the address bar
  and the page source even while masked. It says nothing about the person, and opens nothing without a role here.

## What the console forgets

World Guide's privacy policy promises that after 30 days the record of a request no longer says who asked or
for which place. The backend deletes its traces at that age. The console keeps the times, to compare releases,
but every sync takes the user, the place and the request id out of traces older than that, and all but a short
list of attributes out of their spans. What phones measured never had a user or a place, and goes after 90 days.

Paid calls lose the place at the same age. They keep who made them, when, and what they cost until the
account is deleted, because a user's cost is counted from them. Both keep their times, so someone with the
database in hand could still match an old request to a user. Where that user was is gone.

What new people tap in the app comes under a random number that the app made up. The backend doesn't write down whose
it is, so there is no page that says what a certain user tapped. A journey has the day it began and the seconds since
then, no time of day, and never a place, a search or anything else someone typed: a step has a name from a fixed list
and at most one of the app's own words, like "museums". Ninety days after it began, a journey is deleted. Someone who
turns this off in the app's settings has theirs deleted with the next sync. There is no name in it to mask, so privacy
mode changes nothing here.

That isn't the same as anonymous. With the whole database in hand, someone could match most journeys with a user,
because the seconds between two opened guides fit the requests and paid calls of only one. As long as only a few people
a day are new, the days on the Users page can be enough. So World Guide promises that it stores the steps without the
account and doesn't connect the two, and no more than that. No page here connects them, and none should.

When someone deletes their account, the next sync removes their name and email, and takes their id off
every paid call and request, also where an error names it. Their months of tokens, their risk score and the note
which other accounts are theirs are deleted. Audit entries keep the id: they are the record that it happened.

## Spending limits

World Guide's backend refuses new paid work past its daily and monthly limits, one pair for AI and one for
Google. A stolen token or a bug can't cost more than that, and guides that are already written keep
opening. Below that, everyone has tokens of their own, as many a month as their plan pays for, unless an editor
gives someone another number. The backend counts them and stops people itself, so nobody gets around it by changing
the app, and the console only shows it and asks for changes. Both audit logs keep who changed whose tokens and why,
and privacy mode hides the reason, since it can say who it is.

Overview shows where the backend's limits stand. The backend writes to its audit log when half of one, 80% of
one or all of it is used up. Google's free calls each month don't count, so its total can be lower than
what the charts add up to at list price.

Connections shows how many requests came with Apple's word that they are from the real app (App Check),
which is what to look at before making that a requirement. It turns red when no request had that all week.

## Risk scores

World Guide's backend looks for signs that an account is a bot, or one of many that somebody made to get
around the limits. The console shows what it makes of them: a score from 0 to 100, the reasons, and what it would
lead to. Nothing happens to anyone because of it yet. A score is a guess about someone, so it never comes without
its reasons. The backend sends those in words. The network addresses behind some of them, which it keeps for 30
days and only scrambled, never get here.

Which accounts belong to one person follows from the Apple Account that the app was installed with. The backend
turns that into a value that names nobody. The console only uses it to find the accounts that share it, and no
page shows it.

## Machine credentials

- SCIM tokens: 256-bit random, shown once, stored as SHA-256, revocable, `last_used_at` tracked.
- `WORLD_GUIDE_ADMIN_API_KEY` and `CRON_SECRET` live only in server environment variables.
- `CRON_SECRET` is compared in constant time.
- Connections names the key each service uses and never shows one. The keys for Claude, OpenAI, ElevenLabs
  and Google Maps belong to World Guide's backend; this console doesn't have them.

## Web hardening

- **Content-Security-Policy with a new nonce per request** (`src/proxy.ts`): only scripts this server put in
  the page run, nothing loads from or is sent to another host, and no other site can frame the console.
- Security headers: `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, HSTS, permissions policy.
- Data from the backend is treated as untrusted. Links found on the open web are kept only if they are
  `http(s)`, and characters Postgres can't store are taken out. A trending place, event, job run, alert day,
  phone timing, step in the app, batch of guides, month of tokens or risk score in an unknown shape is skipped. A broken user,
  paid call, log entry or trace stops that stream and shows as an error in Settings: costs and account deletions
  depend on those, so none is dropped in silence.
- Server actions get Next.js's built-in origin check (CSRF); state-changing routes are POST only.
- All SQL is parameterised. SCIM filters are parsed into a whitelist of columns, never interpolated.
- CSV export quotes every cell and neutralises formula injection (`=`, `+`, `-`, `@`).
- OIDC `returnTo` only accepts same-site paths (no open redirect).

## Audit integrity

- Append-only: Postgres triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log`.
- Hash-chained: `hash = sha256(prev_hash | canonical_json(row))`, so every row commits to all the rows before it.
  The row that is hashed includes the random part described under [Privacy mode](#privacy-mode). Writers take a
  lock for the length of their transaction, so rows written at the same moment still form one chain.
- **Verify integrity** on the Audit page recomputes the whole chain and names the first bad row. It is itself
  audited. The tests prove that it catches an edit made with the triggers switched off.
- Someone with superuser access to the database could rewrite the whole chain. That is what the write-once copy
  under [Before production](#before-production) is for.

## This repository is public

- No secrets are committed: `.env` is gitignored and `.env.example` holds placeholders only.
- Seed data is entirely fictional (names, emails on `.example` domains, random uids).
- Don't paste real tenant ids, client secrets, SCIM tokens or World Guide user data into issues,
  screenshots or commits. Record demos with privacy mode on.

## Before production

- Put the app behind HTTPS only and set `APP_URL` to the https origin.
- `DEMO_LOGIN=false`, a strong `SESSION_SECRET`, rotate the Entra client secret before it expires.
- On a computer at home or in an office, listen on that computer only (`next start -H 127.0.0.1`).
  `next start` alone listens on every network it is in.
- Consider Entra **Conditional Access** (MFA, compliant device) on the app registration.
- Rate-limit `/scim/v2` and `/auth/*` at the edge.
- Ship `audit_log` to write-once storage; restrict database superuser access.
