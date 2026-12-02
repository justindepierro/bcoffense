# Cloudflare Authentication, Media, and Deployment Runbook

## Recovery pilot resources

The diagnostics and pause controls described below refer to the deployed
historical pilot, not the release staging source.

The recovery pilot uses a separate Pages project, D1 database, KV namespace,
and private R2 bucket. Run `node scripts/recovery-test-isolation.mjs --verify`
to check their identities without changing them. This is not a deployment
preflight: it does not inspect project bindings, initialize the database, or
deploy the application. Before initial setup,
`node scripts/recovery-test-isolation.mjs --verify-empty-project` also checks
the downloaded Pages configuration, deployment history, production secret
names, and application D1 schema are empty. It is read-only and intentionally
fails once the project is configured. Wrangler's downloaded configuration omits
some binding types; this check also does not inspect preview secrets or verify
that a later deployment is safe. Do not use production resources or credentials
for the pilot. A guarded staging deployment and test accounts are still required.

The read-only `node scripts/recovery-test-pages-guard.mjs --verify-fresh`
queries the full Pages project API, including preview and production bindings
that Wrangler's download omits. It uses the current Wrangler OAuth or API
token in memory, with Wrangler credential logging disabled. Never paste tokens
into chat, source files, or command arguments. The check rejects any existing
binding, secret, Git integration, deployment, unexpected domain, or production
branch other than `staging`. It does not initialize D1 or deploy the application.

The one-time `node scripts/recovery-test-schema.mjs --initialize` is restricted
to a clean, committed `recovery-pilot-local` candidate based on the deployed
release. It verifies both Pages environments and the isolated resource IDs,
requires an empty test project and database, runs fresh-schema tests, applies
only the candidate's archived migrations to the allowlisted D1 database, and
verifies the resulting ledger and critical schema. It refuses to rerun on a
partially initialized database; investigate failures before retrying. It does
not create the test team, accounts, or deploy Pages.
Use `node scripts/recovery-test-schema.mjs --check` to run the same preflight
without applying migrations.

After schema verification, `node scripts/recovery-test-team.mjs --check`
verifies that the isolated database is eligible for team setup. The matching
`--initialize` command creates only the designated disposable team and its
primary-team pointer. It refuses existing users or any other team and can
resume after a partial setup without replacing data. It creates no accounts.

For the isolated pilot only, `bash scripts/setup-recovery-test-credentials.sh`
runs in a private interactive terminal. It verifies the clean candidate,
test project, resources, schema, team, and empty users table before creating
the missing test secrets. Enter a new temporary admin password privately; it
is never printed, written to disk, or passed as an argument. A random session
secret is generated in memory. The script will not overwrite existing secrets;
if interrupted, re-run it to set only missing ones after reviewing any error.
This does not create user accounts or modify production.

The initial test deployment uses `node scripts/recovery-test-deploy.mjs
--deploy` from that clean candidate. It requires the isolated team's primary
pointer, an empty users table, and separate test-only session and static-admin
secrets. It checks the full Pages API, resource IDs, migration ledger and
critical schema, runs the release gate and targeted recovery browser tests,
and packages only tracked app assets and Functions from the candidate commit.
After upload it checks the actual project bindings and deployed source again.
If that final verification fails, the upload may already exist; do not use
the site until it is reviewed. This script never deploys production.

For the control-removal update to the populated pilot, the same script supports
`--check-update <full-candidate-commit>`. This read-only preflight accepts only
the clean `recovery-release-local` branch at the supplied commit and changes
in the narrow control-removal allowlist. It requires the pilot still to be at
`e0eb20338b76ac39bcc9da077fde615eef854ac0`, checks the exact project,
bindings and resources, verifies the unchanged migration ledger and critical
schema, verifies the pilot-only diagnostic and pause controls are absent, and
runs the release gate and focused recovery tests. It checks that the archived
app, Functions, and configuration did
not change during preflight. It checks the team identity, matching workspace
and player-release heads, and account count again before finishing. It does
not write to D1, KV, R2, or Pages.

An update may be attempted with `--deploy-update <full-candidate-commit>` only
after a separate review and explicit approval. It repeats the same checks,
uploads only the archived candidate to the isolated Pages project, and checks
the deployment, bindings, schema and recorded heads afterward. Stop and review
the pilot if the upload is attempted but final checks fail; do not assume it
failed or automatically roll it back.

These checks do **not** lock the site or prove all data is unchanged: they do
not capture unsaved browser work, every D1 record, KV contents, or R2 media.
Before any update, have all pilot users stop editing, preserve any work, and
review the relevant data and recovery plan. Do not resume the pilot merely
because preflight passed. The allowlist and previous-commit pin intentionally
reject other changes and later updates; those require a new review and guard.

On the isolated origin only, an admin can use **Test stale revision (read-only)**
from an Index Card's actions. It checks a historical card against the current
workspace revision, checks that a deliberately older revision returns the
specific conflict, and confirms the current revision did not change during the
test. It sends GET requests only and does not restore a card or exercise the
post-apply review-hold and receipt paths. Remove this temporary diagnostic after
the pilot.

The deployed historical pilot contains two temporary, administrator-only
controls for `recovery-test-team` on the exact isolated origin. These were
used only with separate approval. The control-removal candidate does not
contain them; the historical procedure below is not authorization to repeat
the restores or synthetic edit.

Before either test, stop pilot editing and preserve the test card, browser
work, current workspace and player-release heads. Verify both browser sessions
are on the isolated origin and the intended team, with no pending work.
Record the selected historical card and current card before restoring.

* **Post-apply conflict:** start the corresponding test in one browser and
  confirm the historical restore. The control pauses after saving the card
  locally while the durable review hold is still set. Publish one approved
  synthetic edit from the other browser, verify the cloud head advanced, and
  continue the paused browser. Verify publication is held for review, the
  local restored card remains available, and the newer cloud head is not
  overwritten. Reopen only after preserving local work and verify the hold
  persists.
* **Interrupted publish:** independently prepare a clean pilot state and
  start the corresponding test. It pauses only after a recovery publish
  returns a valid server revision but before the local acknowledgement.
  Record the cloud head, close and reopen that pilot tab, and verify the
  durable attempt record results in a review hold rather than a silent retry.
  Confirm the published head and local work are preserved.

The pause controls are single-use and bound to the initiating team session and
recovery journal. Cancelled or unchanged recoveries do not arm a publish
pause. If a pause, head, card, session, or hold is not as expected, stop:
keep the browser data and do not retry, resolve the hold, or restore another
copy until reviewed. These tests are separate from the earlier read-only
revision check and do not establish media or full player-release readiness.
Keep existing review holds intact until a separate preservation and cleanup
plan is approved.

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
   Edit**, and **D1: Read**. It must not replace or broaden the Pages
   `CLOUDFLARE_API_TOKEN`, which remains scoped to Pages deployment and D1
   preflight only. Keep VAPID values as Cloudflare Worker secrets, never as
   GitHub secrets.

4. **Deploy Pages last**

   Once the queues, Worker, and its existing VAPID secret bindings are ready,
   deploy the Pages producer release through its existing guard:

   ~~~bash
   ./scripts/deploy-cloudflare.sh
   ~~~

   This final step makes Pages Functions enqueue delivery intents. Because the
   Worker and queue already exist, coaches never need to wait for push fanout
   in their publish request.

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
