# Cloudflare Authentication, Media, and Deployment Runbook

## Current release status

This repository contains a Cloudflare canonical release. On July 19, 2026,
production D1 was exported locally, migrations 0011–0017 were applied, and
the remote ledger passed preflight. Pages source commit `a1075e2` was then
deployed, and an authenticated admin published the first canonical workspace
and player-release heads.

The new player-release, team-scoped media, and backup protections are live.
Clean admin, coach, and player-session validation plus legacy-media
reconciliation are still required before treating every historical asset as
canonical.

## What Cloudflare hosts after the containment release

- Static PWA assets and Cloudflare Pages Functions.
- Session login, logout, and current-session endpoints.
- D1 player accounts, team context, session invalidation state, and
  team-scoped diagram manifest pointers.
- R2 immutable diagram/video objects.
- GET /player/release, a small player-only release projection. It is not a
  coach workspace backup.
- Admin-only raw workspace recovery endpoints and admin-only legacy diagram
  migration/repair tooling.
- Team/release-authorized image and clip endpoints.

SYNC_KV remains a recovery/compatibility store for retained workspace snapshots
and clip manifests. Daily workspace and player-release authority is already the
immutable R2 plus D1 revision head; clips remain the outstanding KV transition.

## Required Cloudflare secrets

Set these in the Cloudflare Pages project:

~~~text
AUTH_SESSION_SECRET
AUTH_PRIMARY_TEAM_ID
AUTH_ADMIN_PASSWORD_SHA256
AUTH_COACH_PASSWORD_SHA256
AUTH_PLAYER_PASSWORD_SHA256
~~~

Generate a long random session secret:

~~~bash
openssl rand -hex 32
~~~

### Cloudflare Stream tutorial videos

The `/videos/*` routes (play tutorial videos) require six more Pages secrets.
Until they are set, those routes fail closed with 503 and nothing else in the
app is affected.

~~~text
STREAM_ACCOUNT_ID        Cloudflare account ID (dashboard → Workers & Pages → right sidebar)
STREAM_API_TOKEN         API token scoped to Account → Stream → Edit for this account ONLY
STREAM_SIGNING_KEY_ID    `result.id` from the signing-key creation call below
STREAM_SIGNING_KEY_JWK   `result.jwk` from the same response, stored EXACTLY as returned (it is already base64)
STREAM_WEBHOOK_SECRET    `result.secret` from the webhook registration call below
STREAM_CUSTOMER_CODE     the <code> in customer-<code>.cloudflarestream.com (Stream dashboard → any video → Embed)
~~~

Do not reuse the Pages deploy token: create a separate token with only
**Stream: Edit** so a leaked media credential cannot touch deployments, D1, or
Workers.

Once that token exists, `./scripts/setup-stream-secrets.sh` automates the rest:
it prompts for the account ID, the token (input hidden), and the customer
code, then performs the signing-key and webhook calls below and sets all six
Pages secrets. The manual calls remain documented here for reference and
recovery.

Create the playback signing key once (the private key is shown only in this
response — store it immediately):

~~~bash
curl -s -X POST \
  "https://api.cloudflare.com/client/v4/accounts/<STREAM_ACCOUNT_ID>/stream/keys" \
  -H "Authorization: Bearer <STREAM_API_TOKEN>"
# → result.id  = STREAM_SIGNING_KEY_ID
# → result.jwk = STREAM_SIGNING_KEY_JWK (keep the base64 string unmodified)
~~~

Register the processing webhook (one per account; the response returns the
shared secret):

~~~bash
curl -s -X PUT \
  "https://api.cloudflare.com/client/v4/accounts/<STREAM_ACCOUNT_ID>/stream/webhook" \
  -H "Authorization: Bearer <STREAM_API_TOKEN>" \
  -H "Content-Type: application/json" \
  --data '{"notificationUrl":"https://bcoffense.com/videos/webhook"}'
# → result.secret = STREAM_WEBHOOK_SECRET
~~~

`/videos/webhook` is exempt from session auth in `functions/_middleware.js`
and instead rejects any request whose `Webhook-Signature` HMAC does not verify
against `STREAM_WEBHOOK_SECRET`. Every Stream asset is created with
`requireSignedURLs`, so a leaked playback URL without a fresh token from
`/videos/token` plays nothing.

### Authenticator MFA

Authenticator MFA is intentionally deferred and is not part of the named-account
transition. Revisit it only through a separately reviewed rollout.

Player accounts are stored in D1 with PBKDF2 hashes. Rotate the static staff
secrets to PBKDF2 as well; their historic SHA256 names remain only for
configuration compatibility. Each value hashes:

~~~text
username:password
~~~

For an approved rotation, run the repository script from a terminal with
direct TTY access. It prompts twice without echo and passes the password to
the hashing process through a pipe, not as an argument or environment variable:

~~~bash
./scripts/rotate-static-staff-pbkdf2.sh admin
./scripts/rotate-static-staff-pbkdf2.sh coach
~~~

This changes a production secret immediately. It does not enable shared staff
login: `AUTH_LEGACY_STATIC_STAFF_ENABLED=false` disables both shared staff
accounts regardless of password format. Prefer a named administrator account;
do not re-enable shared access or rotate secrets without a recovery plan.

Session cookies use the host-only __Host-bc_auth prefix. An auth/session rollout
can sign out existing browsers once; that is expected.

### Personal account password changes

Named D1-backed Admin, Coach, and Player accounts can use the header's
**Account security** control to change their own password. It requires the
current password and keeps the browser that completed the change signed in;
other named-account sessions are revoked. Shared legacy credentials intentionally
do not receive this self-service path.

Migration `0027_account_session_epochs.sql` adds the exact per-account session
epoch used for that revocation. Apply it before deploying the corresponding
Pages Functions; the guarded deploy script will stop if the D1 ledger has not
been reconciled first.

## Controlled named-staff transition

The shared environment-backed `admin` and `coach` sign-ins are temporary
break-glass accounts. Establish and test a personal D1-backed administrator
account before retiring those shared staff credentials.

This is a future operator runbook, not authorization to deploy or migrate
production as part of the current task. Do not apply a D1 migration or deploy
production code until the named-account release has been independently reviewed
and passed the release-quality gate.

After that approved release is live, make the transition in this order:

1. Sign in using the existing shared **Admin** account and open **Team
   Settings → Admin security**.
2. Choose **Send my admin invitation**, entering your own email address and
   display name. This creates the one initial named D1 administrator and does
   not change the shared Admin sign-in.
3. Open the invitation yourself in a private window or separate browser
   profile, set a personal password, and sign in as that named administrator.
   Treat the invitation URL as a password-reset link: do not forward it. If
   email delivery is unavailable, copy the private link shown only in the
   still-authenticated legacy Admin session and use it yourself.
4. Verify the named account can open Team Settings, use admin and recovery
   controls, and invite a named coach through the normal staff invitation
   workflow. Keep the recovery details in the team password manager.
5. Only after that separate-login test succeeds, retire shared staff access by
   adding this **production** Pages environment variable in **Workers & Pages
   → _project_ → Settings → Variables and Secrets**:

   ~~~text
   AUTH_LEGACY_STATIC_STAFF_ENABLED=false
   ~~~

   Its value must be the literal `false` (case-insensitive). Leaving it unset
   or using another value keeps the legacy staff fallback enabled.

When the value is `false`, the static `admin` and `coach` passwords are no
longer accepted, and existing static Admin/Coach sessions stop being accepted
at their next protected request. Named D1 administrators and coaches remain
valid. The shared `player` sign-in has its own separate switch (below). The
setting does not delete the old password secrets or any D1 accounts; retain
the rollback procedure and only remove obsolete secrets after a separate,
verified recovery decision.

### Retiring the shared player login

The shared `player` credential (`AUTH_PLAYER_PASSWORD_SHA256`) has its own
deliberate cutoff, independent of staff. Only after every player is confirmed on
a personal invited account, retire the shared login by adding this
**production** Pages environment variable:

~~~text
AUTH_LEGACY_STATIC_PLAYER_ENABLED=false
~~~

Its value must be the literal `false` (case-insensitive); unset or any other
value keeps the shared player fallback enabled (the safe default). When `false`,
the shared `player` password is rejected and any existing shared-player session
stops being accepted at its next protected request. Personal (D1) player
accounts are never affected. The setting does not delete
`AUTH_PLAYER_PASSWORD_SHA256`; keep it until a separate, verified decision to
remove the secret, so the cutoff stays reversible.

## Pages settings

- Framework preset: None
- Build command: leave blank
- Build output directory: /
- Production branch: main

The committed _routes.json routes every request through Pages Functions so
static app assets remain behind the app session boundary.

## Migration-first deployment

Use only the safe deploy script:

~~~bash
./scripts/deploy-cloudflare.sh
~~~

It invokes a read-only D1 migration preflight before staging files. The script
never applies migrations itself. It refuses a deployment when the remote ledger
is behind, ahead of, or otherwise different from the local migration files.

For this canonical release, the approved operator workflow was completed
through the first canonical head; the final clean-session test remains:

1. [x] Back up and inspect production D1.
2. Confirm the current one-team assumption and the intended assignment for all
   currently unassigned users. Migration 0011 only backfills users when
   exactly one team exists.
3. [x] Review migrations 0011–0017 and apply them intentionally:

   ~~~bash
   wrangler d1 migrations apply bcoffense-db --remote
   ~~~

4. [x] Verify the remote ledger and new tables/indexes. In particular, confirm
   app_settings.primary_team_id, user team_id values,
   team_media_manifests, account_session_state, discussion integrity tables,
   workspace revision tables/current head, and the team-scoped play_likes
   uniqueness rule. Confirm the 0017 quarantine removed only unsafe D1
   pointers and did not delete R2 objects.
5. [x] Run ./scripts/deploy-cloudflare.sh again. It must pass preflight before any
   Pages deployment begins.
6. [x] Sign in as an admin and bootstrap the first canonical workspace/release head
   from retained recovery data. GET /player/release is intentionally read-only
   and will not publish a release during a player request.
7. [ ] Test a clean player session and a second coach session before announcing a
   practice or changing archived media.

Do not deploy the repo root directly with the generic Pages command below. The
repository can contain local-only files that must never be uploaded as static
assets.

~~~bash
wrangler pages deploy .
~~~

## Manual GitHub Actions production deploy

`.github/workflows/deploy-production.yml` adds a manual **Deploy Production**
workflow. It checks out the dispatched revision and delegates all release work
to `./scripts/deploy-cloudflare.sh`; that script refuses any revision that is
not the current tip of `origin/main`, then runs the canonical quality gate,
read-only D1 migration preflight, media-health Worker deployment and source
verification, Pages upload, and final source verification.
The workflow first runs that quality gate in a credential-free verification
job. The protected deployment job runs the guarded script again; the script
does not export its Cloudflare credentials to its mandatory quality-test child
processes, and restores them only for the D1 and Pages commands after the gate
passes.

Before enabling it, configure this outside the repository in **GitHub →
Settings → Environments**:

1. Create an environment named `production`.
2. Restrict deployment branches to `main`, add required reviewers, and prevent
   self-review if the team's GitHub plan supports those controls.
3. Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment
   secrets. Scope the token to only this Cloudflare account with **Cloudflare
   Pages: Edit** and **D1: Read** permissions; the release script deploys
   Pages and reads the D1 migration ledger and physical schema.
4. Add a separate `CLOUDFLARE_MEDIA_WORKER_API_TOKEN` environment secret,
   scoped to this account with **Workers Scripts: Edit**. This credential is
   used only for the media-health Worker, never Pages or the quality gate.
   Do not broaden or replace the Pages token with Worker permissions.

Run the workflow from the Actions tab on `main`. The token is passed only to
the protected deployment job as an environment variable and is never printed
by the workflow. Keep the Pages runtime secrets listed above in Cloudflare;
they are not duplicated in GitHub because the guarded deploy script verifies
their bindings remotely.

### Local media-health authorization

Local releases use the same guarded script. When no dedicated media Worker
token is supplied, it explicitly selects the `bcoffense-media-health` Wrangler
auth profile, without changing the default Pages login:

~~~bash
env -u CLOUDFLARE_API_TOKEN -u CF_API_TOKEN \
  wrangler auth create bcoffense-media-health \
  --scopes account:read user:read workers_scripts:write
./scripts/deploy-cloudflare.sh
~~~

Keep Wrangler's default callback port **8976**. Changing `--callback-port`
changes only the listener; Cloudflare still redirects to port 8976 unless a
forwarder is configured. If consent has expired or already been used, start a
fresh authorization flow rather than refreshing the old callback URL.

The release deploys the media-health Worker first, tags its version with the
full release commit, and verifies that version serves 100% of its deployment.
If that check fails, Pages is not uploaded. Schema migrations remain a separate,
intentional operation; the release script never applies them or starts a season.
The notification Worker retains its independent deployment and credentials.

## Durable notification outbox Worker rollout

The notification queue has a separate Worker deployment boundary. Keep it
separate from the Pages release: the Pages Functions only enqueue opaque D1
outbox IDs, while `bcoffense-notification-delivery` owns retries and Web Push
delivery.

Never generate, rotate, or overwrite the VAPID key pair during this rollout.
Existing browser push subscriptions are tied to the current public key. Copy
the existing production values to the Worker securely; do not create a new key
pair, place values in GitHub, commit them, or paste them into a shell command.
A future VAPID rotation needs a dedicated resubscribe rollout.

Perform the first production rollout in this exact order:

1. **Apply migration 0030**

   Review the migration, back up production if appropriate, then apply it
   intentionally. The guarded deploy scripts do not apply migrations.

   ~~~bash
   npx --yes wrangler@4.112.0 d1 migrations apply bcoffense-db --remote
   ./scripts/cloudflare-preflight.sh
   ~~~

2. **Create the production queue and DLQ**

   Create both queues exactly once. Do not enable the Pages producer yet.

   ~~~bash
   npx --yes wrangler@4.112.0 queues create bcoffense-notifications
   npx --yes wrangler@4.112.0 queues create bcoffense-notifications-dlq
   ~~~

3. **Bootstrap the Worker and preserve its VAPID secrets**

   The Worker config is `wrangler.notifications.toml`. Add the three existing
   production VAPID values as Worker secrets through secure interactive
   prompts. On a first setup, setting a secret can create the named Worker
   shell; that is expected. Do not supply a value as a command-line argument
   and do not use `echo` to pipe it.

   ~~~bash
   npx --yes wrangler@4.112.0 secret put VAPID_PRIVATE_KEY --config wrangler.notifications.toml
   npx --yes wrangler@4.112.0 secret put VAPID_PUBLIC_KEY --config wrangler.notifications.toml
   npx --yes wrangler@4.112.0 secret put VAPID_SUBJECT --config wrangler.notifications.toml
   ./scripts/deploy-notification-worker.sh
   ~~~

   The guarded Worker script requires an exact, clean `origin/main`, runs the
   full release-quality gate with Cloudflare credentials removed from its test
   child processes, performs the read-only D1 preflight, checks only the three
   Worker secret names, and then deploys with pinned Wrangler 4.112.0.

   For GitHub Actions, use the separate manual **Deploy Notification Worker**
   workflow. In the protected `production` environment, add
   `CLOUDFLARE_NOTIFICATION_WORKER_API_TOKEN` in addition to the existing
   account ID. Scope this token to the one Cloudflare account with only the
   permissions the Worker path needs: **Workers Scripts: Edit**, **Queues:
   Edit**, and **D1: Read**. The deploy script uses the existing resource
   bindings with Wrangler's automatic provisioning disabled. Keep the Pages
   `CLOUDFLARE_API_TOKEN` scoped to Pages deployment and D1 preflight only.
   Store VAPID values in Cloudflare Worker secrets.

4. **Deploy Pages last**

   Once the queues, Worker, and its existing VAPID secret bindings are ready,
   deploy the Pages producer release through its existing guard:

   ~~~bash
   ./scripts/deploy-cloudflare.sh
   ~~~

   This final step makes Pages Functions enqueue delivery intents. Because the
   Worker and queue already exist, coaches never need to wait for push fanout
   in their publish request.

### Scheduled Bulletin Board posts

Apply the scheduled-posts D1 migration first. Deploy the notification Worker
with `./scripts/deploy-notification-worker.sh` before deploying Pages. The
Worker uses `CLIPS` to recheck released attachments and roster tags before
publication. It uses the existing bucket binding and VAPID secrets.

The Worker checks for due posts every minute and keeps its five-minute
notification repair on a separate trigger. Check both schedules in the
Worker's Triggers tab and confirm successful minute invocations. New triggers
can take up to 15 minutes to start running.

### Bulletin Board post audiences

Apply `0069_team_stream_audiences.sql`, then deploy the notification Worker
before deploying Pages. Both services use the same audience check for alerts.
Existing posts and scheduled drafts keep their whole-team audience. After
restricted posts have been published, any rollback must keep the audience
checks in both services.

### Bulletin Board scheduled reminders

Apply `0070_team_stream_reminders.sql`, then deploy the notification Worker
before deploying Pages. The existing minute trigger checks due reminders. The
outbox checks the current event, review, and player progress before delivering.

### Bulletin Board photos and PDFs

Apply `0073_team_stream_attachments.sql`, then deploy the notification Worker
before deploying Pages. The Worker and Pages both verify files on scheduled
posts. The existing private `CLIPS` bucket stores the bytes. The Pages file
route checks the current post audience before each photo or PDF read.

### Bulletin Board conversation alerts

Apply `0074_team_stream_conversation_preferences.sql`, then deploy the
notification Worker before deploying Pages. Both use the same current
preference and post audience when deciding whether to deliver an alert.

### Team calendar subscriptions

Apply `0075_team_calendar_subscriptions.sql` before deploying Pages. Team
publishers can enable or revoke the feed from **Home → Team calendar →
Subscribe**. Signed-in team members can copy the link for their calendar app.

The link grants read access to the current season's published team-wide event
times, titles, and locations. Calendar apps fetch it without a BCOffense
session. Keep the link private and revoke it if it reaches the wrong audience.
Revoking stops future fetches. A calendar app can still display its last synced
copy until it refreshes or the subscriber removes the calendar.

## Daily media workflow after the containment release

### Diagrams

1. A coach attaches or replaces a diagram.
2. The app saves the local copy and starts the Cloudflare upload automatically.
3. The status dock reports the meaningful state: saving, saving when online,
   saved, conflict, or an actionable failure.
4. The server stores an immutable team/versioned R2 object and conditionally
   advances the team D1 manifest pointer.
5. A released player resolves the same stable media ID from the cloud. There
   is no normal Publish Media action.

If a second coach changed the diagram first, the stale upload receives a
conflict rather than silently replacing the newer diagram. The newer and older
immutable bytes are retained for recovery until an explicit lifecycle policy
exists.

### Player releases and practices

Players use Refresh team app to fetch their scoped release. They must never use
a raw cloud-backup restore. The release includes only approved player scripts,
player-safe play fields, signals, settings, and media IDs.

During this transition, the retained workspace backup is still an admin-only
recovery object and player releases are stored in namespaced KV. The final
automatic workspace-revision system is not complete yet. If an initial or
recovery player release is missing, an admin rebuilds it; a player request does
not implicitly publish one.

### Clips and videos

Clip access is team/release-gated in the containment checkout, but clip
metadata remains a KV transition and the legacy primary-team fallback still
needs retirement. Treat the automatic, durable diagram workflow as the proven
path; do not claim the same offline/retry guarantee for every video clip until
the unified outbox and D1 clip-manifest phase is complete.

## Recovery and support

### A player cannot see a newly released practice or diagram

1. Confirm the player is assigned to the intended team and can load a current
   player release.
2. Confirm the release contains the practice/media ID and the team D1 manifest
   has a current diagram pointer.
3. Check the workspace status dock for a pending upload, conflict, or auth
   error; do not ask the player to restore a coach backup.
4. Use the admin-only recovery/rebuild path only when a release is missing or
   legacy data is being migrated.
5. Test again in a clean player session. If a cached role switch is suspected,
   sign out, close the app, and sign back in after the new service worker has
   activated.

### Archived legacy diagrams

Legacy objects are retained as recovery evidence. An admin may audit, migrate,
or repair one only with the stable media ID and verified current and archived
checksums. Never select an old object based only on a play name, script
position, tag, or broad inventory match.

### Workspace recovery

Raw cloud backup access is admin-only. It is for recovery, not daily player
sync. Before an intentional restore, export local state, validate the source,
and verify the playbook and active practice afterward. The final staged/atomic
restore and rollback system remains roadmap work.

## Storage bindings

The app expects a KV binding named:

~~~text
SYNC_KV
~~~

The repo wrangler.toml holds the production binding. To recreate it on a
different account:

~~~bash
npx wrangler kv namespace create bcoffense_sync
~~~

Place the returned namespace ID in wrangler.toml:

~~~toml
[[kv_namespaces]]
binding = "SYNC_KV"
id = "YOUR_NAMESPACE_ID"
~~~

This document deliberately does not promise current Cloudflare free-tier quotas
or rate limits. Check current Cloudflare documentation before sizing storage,
uploads, or migration work.

## Local Pages Function testing

Create a local .dev.vars from .dev.vars.example and fill in real test secrets.
Do not commit it.

~~~bash
npx wrangler pages dev . --kv=SYNC_KV
~~~

Use a local D1/R2-compatible test setup for routes that depend on team context
or media manifests. A local test is not proof that production migrations or
production player authorization are complete.
