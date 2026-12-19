# Bulletin Board roadmap

Bulletin Board is the dedicated tab for the live team feed. Player Home brings practice and homework together above the pinned or latest post. Coach Home puts current prep, practice publishing, and Player Inbox above the same team preview.

## The daily workflow

1. A coach opens Bulletin Board, starts a team post, and writes “Review these five plays before tomorrow.”
2. The coach adds published plays, orders the set, and can type `@` to link a published play or practice. Selecting a play from the mention picker can add its card to the same set.
3. Each play card shows its name, play type, and a released diagram preview. A play without a diagram shows a labeled type symbol. Run, Pass, Screen, RPO, and Play Action each have a recognizable default, with a general football symbol for other types.
4. A player taps a card to open Swipe View on that play and can swipe through the rest in the coach’s order. **Review all** starts at the first play. Closing Swipe View returns to the same position in the feed. An `@` practice link opens that released practice in its published order.
5. Players and coaches can tap 👍, leave a comment, or ask a question in the post’s thread. A question can reference a play with `@`. Coaches can open player questions from Player Inbox. A reply alerts the author of the message it answers, and Updates opens that exact reply. When the original asker taps **I understand**, their question turns green.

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

- [x] Add **Share to Bulletin Board** from Playbook and saved collections and practices. Preview what players can open before adding it to the private draft. Preserve collection order and link full practices in published order.
- [x] Let staff pin one current team post. Keep today’s practice and homework compact on Player Home, and keep publishing, unanswered questions, and current prep prominent on Coach Home.
- [x] Serve smaller, versioned thumbnails when a matching diagram preview is available. A simulated 320-pixel phone requested about 464 KiB for five full PNG diagrams and about 17 KiB for their 192-pixel WebP previews. Eligible uploads create a small WebP or PNG from the approved diagram bytes. Earlier uploads can still display the approved original.
- [x] Prepare the rollout for the one active player team. Test player, coach, and admin behavior on iPhone WebKit, narrow Chromium, and iPad with isolated accounts. Verify cold opens, account changes, season rollover, and withdrawn plays.

## Milestone 4 — Comments, questions, and replies

- [x] Give players and staff, including the original poster, a speech-bubble **Comment** button and a question-mark **Ask a question** button. Both open the same thread and keep the post and draft in place.
- [x] Highlight questions in yellow. Show whether a question is open or has a reply. Once another person answers, the asker can choose **I understand**. Show the confirmed question in green with an **Understood** label, including on phones and for screen reader users.
- [x] Allow replies to comments, questions, and replies. Show which message each reply answers. Alert the parent message’s author and open the exact reply from Updates.
- [x] Keep unanswered player questions in Player Inbox and give players a way back to their questions from My Questions. Apply the existing review and private receipt behavior to comments and replies.
- [x] Verify the poster and a player can each start a comment or question, reply within a branch, and retry a delayed send. Verify only the original asker can confirm that they understand.

## Milestone 5 — Player and group tags

- [x] Let staff tag a player with `@` and pick an active account explicitly linked to a player in Team Settings. Keep published plays and practices available in the same picker. Save the selected identities with the post or reply.
- [x] Use the position groups and roster tags already in Team Settings for `#receivers`, `#skill`, `#qbs`, `#runningbacks`, and `#line`. Preview the group’s active recipients. Ask staff to review the updated recipients if a roster change makes their preview stale.
- [x] Support tags in team posts and threads. Deliver one alert per recipient when a player is tagged directly, belongs to overlapping groups, or is already the recipient of the reply. Tags direct alerts within the post’s existing team audience.
- [x] Verify the picker, group membership changes, account switches, delayed retries, and exact alert destinations with isolated mobile accounts.

## Milestone 6 — Tutorial videos in the thread

- [x] Add a paperclip for staff to attach a ready tutorial from the play’s video library to a post or reply. Show the video name and related play before sending.
- [x] Play the attachment inline after a tap using signed tutorial playback. Keep the reader’s place in the thread.
- [x] Store the tutorial and play references together. Check the current player release before opening playback and show an unavailable state if the coach withdraws the play or tutorial.
- Live tutorial reconnect and expired playback links still need [physical device verification](#physical-device-checks).

## Milestones 7–11 — 20 follow-on features

A coach can correct Friday walkthrough’s start time, and a player can save the updated event from the same card on a phone.

### Milestone 7 — Post controls

1. [x] **Edit published posts.** Let the author update text, links, and play attachments. Keep the post link and conversation together, show an **Edited** label, and warn if someone saved a newer revision while the edit was open. Make sending an alert for a correction an explicit choice.
2. [x] **Withdraw and restore posts.** Let publishing staff withdraw their own posts and team admins withdraw any team post. Restore posts and their original discussions from a private list. Show an unavailable state for old links while the post is withdrawn.
3. [x] **Schedule posts.** Let publishing staff with a named account pick a date and time, starting from the team time zone. Preview the audience and alerts before scheduling. Reschedule or cancel upcoming posts from a private queue. Publish in the background after checking the author’s access and linked resources.
4. [x] **Post to a specific audience.** Let staff choose the whole team, staff only, or selected roster groups. The post, its thread, attachment links, calendar entry, and alerts all check the audience. Staff can read posts for their team. Group posts use the player accounts reviewed at publication. Scheduled group posts wait for a new review if the roster preview changes.

### Milestone 8 — Team dates and attendance

5. [x] **Event cards.** Put practices, games, meetings, and deadlines on the board. Include a time zone, start and end times or a due date, and room for location and instructions. Start from an existing scheduled game or link a published practice so players can open it from the card.
6. [x] **Add to phone calendar.** **Add to calendar** exports the current details for a one-time `.ics` import, and **Google Calendar** opens a prefilled event. Both include a link back to BCOffense for event details and instructions.
   - **Dashboard Team Calendar.** Browse published events by month on coach and player Home. Open an event’s details from the calendar, and follow its post link when it was shared to Bulletin Board. Staff with publishing access can start a new event on a selected day.
7. [x] **RSVP for events.** Let players choose **Going**, **Can’t make it**, or **Unsure**, then change their answer. Give staff a private roster view of current responses, players who haven’t responded, and players who need to confirm an updated event.
8. [x] **Update or cancel an event.** Keep the original card and conversation, mark the change on Bulletin Board and Team Calendar, alert players, and offer an updated one-time calendar entry when the event moves.

### Milestone 9 — Player follow-through

9. [x] **Required acknowledgments.** Let staff ask players to tap **I’ve read this** for a key announcement. Give staff a private list of who confirmed the current version and who still needs a follow-up. Ask players to confirm again when staff update a post that requires it.
10. [x] **Assign a play review.** Turn attached plays or a published practice into an ordered review checklist with a due date. Players can open and mark each available play reviewed. Staff can see a private completion summary. Changing the assigned plays resets progress, and editing the due date preserves it.
11. [x] **Run a team poll.** Add a short multiple-choice poll to a post with a closing time. Let players update their vote while the poll is open. The author can show anonymous totals while voting is open, after a player votes, or once the poll closes.
12. [x] **Send scheduled reminders.** Staff can open **Reminders** from a published event or play review. An event reminder skips players who declined, an RSVP reminder skips players who already answered, and a play-review reminder skips completed checklists. Check the post audience again at delivery. Moving or canceling an event, withdrawing the post, or changing the review assignment ends its old reminders.

### Milestone 10 — Find and revisit posts

13. [x] **Search Bulletin Board.** Find posts and replies you can open by text, author, play name, or event title. Jump to the matching post or reply and return to the search results.
14. [x] **Filter the feed.** Switch between **All posts**, **Announcements**, **Events**, **Play review**, **Questions**, and **Upcoming**. Upcoming shows active dates shared to the Board in calendar order. Search still covers the whole Board.
15. [x] **Save posts privately.** Players and staff can bookmark posts from **Post options**, reopen them from **Saved** on any signed-in device, and remove them from their own list. Saved only shows posts they can still open.
16. [x] **Copy a post or reply link.** Copy a direct link from a post’s options or an approved thread message. Sign-in returns the recipient to the exact post or message, with current team, season, and audience access checked on open.

### Milestone 11 — Faster posting and fewer unnecessary alerts

17. [x] **Reusable post templates.** Coaches can start a draft for game-day details, film review, or a practice reminder from **Create**. **Duplicate post** copies a past post into a fresh draft for reviewing dates, audience, and alerts before publishing.
18. [x] **Attach photos and PDFs.** Staff can attach up to four files to a Bulletin Board post. Photos preview on the post and PDFs have named downloads. Each file read checks access to the post for the current team, season, and audience.
19. [x] **Follow or mute a conversation.** Members can follow, mute, or return to default alerts from the post or a thread alert in Updates. Muting quiets general thread activity while direct replies, mentions, and team notices remain available.
20. [x] **Subscribe to a team calendar.** From **Home → Team calendar → Subscribe**, staff with team publishing access can enable and revoke a private link. Team members can add it to their calendar for published team-wide dates, reschedules, and cancellations as their calendar app refreshes.

## Physical device checks

Chromium and WebKit browser tests cover tutorial reconnect and expired links with fixture media. Automated calendar tests cover time zones, reschedules, cancellations, and subscription revocation.

- [ ] Verify reconnect and expired playback links with live tutorial media in a Bulletin Board thread on physical phones.
- [ ] On physical iPhone and Android devices, check one-time calendar imports and duplicate handling from the browser and installed app. Verify when subscribed calendar apps refresh reschedules and cancellations, including around daylight saving time.

## Feed presentation

- Give each post its own card with an author, time, reactions, and a conversation count. Expand the thread beneath the post’s actions while keeping the feed in place. Show conversation loading and retry inside the card.
- Keep replies close to their parent. Fold longer comment branches behind their reply count, and expand the branch when someone opens a link to a specific reply.
- Show released diagrams as play thumbnails. Use a football diagram icon and the play type’s color when an image is missing or fails to load.
- Offer quick reactions using outline icons and an emoji picker for composing posts and replies.
- Open the post reaction picker from the reaction button. Label and outline posts, play shares, calendar events, polls, and reviews by type.
- Keep the desktop tab strip above long feeds. Return from Board study in one step and restore the original post and scroll position.
- Support bold, italic, text colors, highlights, and links in post drafts and published posts, including on phones.
- Keep staff controls in each post’s options menu, use a compact study preview for single plays without a released diagram, and place the reply composer beside its parent message.
- Group formatting and emoji tools, with play and video attachments ahead of audience options in the post composer.
- Keep the focused field above the mobile keyboard. Let the keyboard Send key submit thread messages, with a New line control for longer replies. Show a green check when the server confirms a post or message.

## Calendar improvements

- Calendar event types include **Weight room** and **Team event**.
- Staff can copy an event and paste a new draft on a selected day. The copy keeps the event details and duration and has its own conversation and attendance.
- The agenda groups events by date, and **Today** returns to the current date.

## Data and delivery rules

- Store each post and its ordered references under the current team and season. The player release is the authority for play and practice availability when a coach selects an attachment, when the server accepts the post, and when a player opens it. A withdrawn item shows an unavailable state.
- Store stable released IDs and the author’s attachment order. Resolve the player-facing title, play type, and diagram version from the approved release. A post’s set opens as a review in the existing presenter and leaves saved practices intact.
- Keep Bulletin Board posts accessible through their own feed and exact links. Reuse the existing private drafts, moderation, notification outbox, and account-scoped delivery patterns as each feature comes online.
- Give feed cards and composers their own render lifecycle so Home refreshes preserve typing, focus, and scroll. Use immediate sender feedback, with explicit pending, saved, and retry states.
