/**
 * Web Push deep-link contract.
 *
 * Keeps the encrypted push payload, service worker click handoff, and
 * authenticated in-app router aligned without requiring a browser push vendor.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");

const [webPush, notifications, worker, deliveryWorker, client, threadRoute, discussionEvents, migration] = await Promise.all([
  source("functions/_lib/web-push.js"),
  source("functions/_lib/d1-notifications.js"),
  source("sw.js"),
  source("workers/notification-delivery-worker.js"),
  source("js/app-notifications.js"),
  source("functions/api/threads/[playId].js"),
  source("functions/_lib/discussion-notification-events.js"),
  source("migrations/0048_discussion_notification_events.sql"),
]);

assert.match(webPush, /notificationId: notification\.notificationId \|\| ""/, "the encrypted push payload preserves the inbox receipt");
assert.match(deliveryWorker, /new URLSearchParams\(\{ pushId: notificationId \}\)/, "the cold launch URL carries the exact receipt");
assert.match(notifications, /deliveryKind: "team_broadcast"[\s\S]*?deepLink,[\s\S]*?tag:/, "team publishes persist their released destination in the durable outbox");
assert.match(deliveryWorker, /body: "You have a new team update\."[\s\S]*?notificationId: delivery\.id/, "device previews are generic and carry the matching outbox ID");
assert.match(migration, /INSERT OR IGNORE INTO notifications\s+\(id,[\s\S]*?\)\s+VALUES\s+\(NEW\.id, NEW\.recipient_user_id/, "delivery and owned inbox record share an ID");
assert.match(discussionEvents, /deepLink: `play:\$\{encodeURIComponent\(row\.play_id\)\}\?post=\$\{encodeURIComponent\(row\.post_id\)\}`/, "discussion pushes preserve the exact approved post destination");
assert.match(threadRoute, /publishDiscussionNotificationEvents\(\{ env: context\.env \}, result\.id\)[\s\S]*context\.waitUntil\(dispatch\)/, "a saved discussion post reconciles its own durable event after the sender receipt");
assert.match(worker, /function safePushTarget\(rawUrl\)/, "the service worker refuses external click targets");
assert.match(worker, /data: \{[\s\S]*?notificationId: String\(payload\.notificationId \|\| ""\)/, "browser notification data retains the exact receipt");
assert.match(worker, /client\.postMessage\(\{ type: "PUSH_NOTIFICATION_CLICK", deepLink, notificationId \}\)/, "the already-open app receives the same receipt");
assert.match(worker, /client\.postMessage\(\{ type: "PUSH_NOTIFICATION_RECEIVED" \}\)/, "foreground invalidation does not disclose the notification or its destination");
assert.match(worker, /clients\.openWindow\(url\)/, "a closed app opens the encoded same-origin destination");
assert.match(client, /url\.searchParams\.get\("pushId"\)/, "cold launches consume the receipt from the URL");
assert.match(client, /PUSH_NOTIFICATION_CLICK/, "open-app push clicks are consumed from the service worker message");
assert.match(client, /PUSH_NOTIFICATION_RECEIVED"[\s\S]*_refreshVisibleNotifications\(\{ followUp: true \}\)/, "receiving a push refreshes the active account's feed without routing to the content");
assert.match(client, /app-ready[\s\S]*?auth-locked[\s\S]*?authLoginOverlay/, "the pending click waits for secure sign-in and a ready shell");
assert.match(client, /await fetch\(`\/api\/notifications\/\$\{encodeURIComponent\(receipt\.id\)\}`[\s\S]*?await openNotifDeepLink\(`\$\{item\.id\}::\$\{item\.deepLink\}`, item\)/, "the click obtains the owned inbox record and uses its authorized destination");

console.log("push deep-link contract: encrypted receipt, service-worker handoff, and authenticated routing passed");
