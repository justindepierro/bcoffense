# Bulletin Board roadmap

Bulletin Board is the dedicated tab for the live team feed. Player Home previews the latest post and keeps practice and homework within easy reach. Coach Home puts a path to the board alongside current prep, publishing, and unanswered questions.

## The daily workflow

1. A coach opens Bulletin Board, starts a team post, and writes “Review these five plays before tomorrow.”
2. The coach adds published plays, orders the set, and can type `@` to link a published play or practice. Selecting a play from the mention picker can add its card to the same set.
3. Each play card shows its name, play type, and a released diagram preview. A play without a diagram shows a labeled type symbol. Run, Pass, Screen, RPO, and Play Action each have a recognizable default, with a general football symbol for other types.
4. A player taps a card to open Swipe View on that play and can swipe through the rest in the coach’s order. **Review all** starts at the first play. Closing Swipe View returns to the same position in the feed. An `@` practice link opens that released practice in its published order.
5. Players tap 👍 or ask a question in the post’s thread. A question can reference a play with `@`. A coach can read and answer it from the post or from Player Inbox. Updates can open the exact post or reply.

## Milestone 1 — Posting and study from Home

- [x] Give players, coaches, and admins a shared mobile-first feed with a clear empty state and chronological paging. Preview the latest post on Home.
- [x] Give staff with team publishing permission a composer with a private draft, a searchable released-play picker, ordering controls, and `@` links for released plays and practices.
- [x] Display play cards with lazy-loading diagram previews and labeled type symbols. Open the exact ordered set in Swipe View from any card or relevant play mention.
- [x] Show a private pending receipt immediately and reconcile it with the saved post. Retry an uncertain send with the same ID. Restore a draft only for its originating account, team, and season.
- [x] Verify that a coach can post five plays from a narrow phone, a player can open the third card and swipe to the fourth, and a practice mention opens its released practice. Exercise a missing diagram, failed send, and access after a play is retired.
- [x] Move the full feed into the Bulletin Board tab. Make it directly reachable on phones and refresh it while visible. Preserve post links and the player’s place after Swipe View.

## Milestone 2 — Feedback and coach follow-through

- [x] Add a one-tap 👍 reaction and a single thread per post. Preserve the post and scroll position while a player sends a question or a coach replies.
- [x] Give questions optional play context and show unanswered Bulletin Board questions in Player Inbox. Show a player’s Bulletin Board questions in My Questions alongside play questions.
- [x] Apply the same team permissions and moderation decisions used for play discussions. A held contribution has a private sender receipt until staff review it from Moderation or the post’s thread.
- [x] Add an optional **Notify team** control for important posts. Route question alerts to the posting coach when eligible and answer alerts to the player. Update reaction counts quietly. Opening an alert marks it read once the exact post or reply is visible.
- [x] Verify a five-play post, player reaction and question, coach answer, and exact reply alert with distinct accounts and a delayed connection on narrow Chromium, iPhone WebKit, and iPad WebKit in both orientations.

## Milestone 3 — Daily Home and rollout

- [ ] Add **Share to Bulletin Board** from Playbook, then preview the resolved released plays before sharing a saved collection or practice.
- [ ] Let staff pin one current team post. Keep today’s practice and homework compact on Player Home, and keep publishing, unanswered questions, and current prep prominent on Coach Home.
- [ ] Add smaller versioned previews if measured diagram transfer makes feed cards slow on mobile. Keep the feed responsive during refresh, presentation, and reconnect.
- [ ] Pilot with one team. Check player, coach, and admin behavior on iPhone WebKit, narrow Chromium, and iPad. Include cold opens, account switches, a season rollover, and a withdrawn play.

## Data and delivery rules

- Store each post and its ordered references under the current team and season. The player release is the authority for play and practice availability when a coach selects an attachment, when the server accepts the post, and when a player opens it. A withdrawn item shows an unavailable state.
- Store stable released IDs and the author’s attachment order. Resolve the player-facing title, play type, and diagram version from the approved release. A post’s set opens as a review in the existing presenter and leaves saved practices intact.
- Keep Bulletin Board posts accessible through their own feed and exact links. Reuse the existing private drafts, moderation, notification outbox, and account-scoped delivery patterns as each feature comes online.
- Give feed cards and composers their own render lifecycle so Home refreshes preserve typing, focus, and scroll. Use immediate sender feedback, with explicit pending, saved, and retry states.
