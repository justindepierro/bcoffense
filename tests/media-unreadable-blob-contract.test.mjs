import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFile(new URL(file, `file://${root}/`), "utf8");
const [outbox, images, clips, cloud, storage, storageUi, appInit, imageRoute] = await Promise.all([
  read("js/media-upload-outbox.js"),
  read("js/play-images.js"),
  read("js/play-clips.js"),
  read("js/cloud-sync.js"),
  read("js/storage.js"),
  read("js/storage-ui.js"),
  read("js/app-init.js"),
  read("functions/images/file.js"),
]);

// Run the real isBlobReadable against a Blob whose backing file is gone.
const start = outbox.indexOf("async function isBlobReadable");
const end = outbox.indexOf("function _now()");
assert.ok(start > 0 && end > start, "isBlobReadable is defined in the outbox");
const context = vm.createContext({ Blob });
vm.runInContext(`${outbox.slice(start, end)}\nthis.isBlobReadable = isBlobReadable;`, context);

class DiscardedBlob extends Blob {
  slice() {
    return { arrayBuffer: () => Promise.reject(new DOMException("blob file is gone", "NotFoundError")) };
  }
}

assert.equal(await context.isBlobReadable(new Blob(["abc"])), true, "an intact blob is readable");
assert.equal(await context.isBlobReadable(new Blob([])), false, "an empty blob is not usable");
assert.equal(await context.isBlobReadable(null), false, "a missing blob is not usable");
assert.equal(await context.isBlobReadable(new DiscardedBlob(["abc"])), false, "a blob whose file Safari discarded is unreadable");

assert.match(images, /isBlobReadable\(job\.blob\)[\s\S]{0,400}terminal: true/, "diagram retries block unreadable files instead of retrying forever");
assert.match(clips, /isBlobReadable\(job\.blob\)[\s\S]{0,400}terminal: true/, "video retries block unreadable files instead of retrying forever");
assert.match(images, /isBlobReadable\(blob\)[\s\S]{0,500}_del\(key\)/, "unreadable cached diagrams are dropped so they re-download");
assert.match(cloud, /const readable = await window\.mediaUploadOutbox\.isBlobReadable/, "held-media review detects unreadable files");
assert.match(cloud, /verified && readable/, "unreadable files cannot be retried");

// The dock explains a failing upload with the server's status and reason.
{
  const begin = outbox.indexOf("function describeIssues");
  const finish = outbox.indexOf("async function refreshHealth");
  assert.ok(begin > 0 && finish > begin, "describeIssues is defined in the outbox");
  const ctx = vm.createContext({});
  vm.runInContext(`${outbox.slice(begin, finish)}\nthis.describeIssues = describeIssues;`, ctx);
  const text = ctx.describeIssues([
    { kind: "diagram", label: "Rip IZ", state: "queued", attempts: 8, lastStatus: 502, lastError: "Diagram upload could not be verified yet." },
    { kind: "clip", label: "", state: "blocked", attempts: 1, lastStatus: 0, lastError: "" },
  ]);
  assert.match(text, /Diagram "Rip IZ" \(server said 502\): Diagram upload could not be verified yet\. — tried 8 times/);
  assert.match(text, /Video: needs review — tried 1 time$/m);
}
assert.match(outbox, /lastStatus: Math\.max\(0, Number\(opts\.status \|\| error\?\.status/, "retries record the HTTP status");
assert.match(outbox, /blockUnreadableJobs\(queued\)/, "startup flags unreadable queued files immediately");
assert.match(images, /status: result\.status/, "diagram retries pass the server status through");
assert.match(imageRoute, /console\.error\("Diagram upload verification failed:"/, "the server logs a failed diagram verification");

// Persistent storage is requested once and reported honestly.
{
  const begin = storage.indexOf("let _durableStorageStatus");
  const finish = storage.indexOf("let _pbEstimatedBytes = 0;");
  assert.ok(begin > 0 && finish > begin, "durable storage helpers are defined in storage.js");
  const run = async (navigator) => {
    const ctx = vm.createContext({ navigator, console: { warn() {} }, Date });
    vm.runInContext(`${storage.slice(begin, finish)}\nthis.run = ensureDurableBrowserStorage; this.get = getDurableStorageStatus;`, ctx);
    await ctx.run();
    return ctx.get();
  };
  const granted = await run({ storage: { persisted: async () => false, persist: async () => true, estimate: async () => ({ quota: 100, usage: 10 }) } });
  assert.equal(granted.state, "persistent");
  assert.equal(granted.quotaBytes, 100);
  const denied = await run({ storage: { persisted: async () => false, persist: async () => false } });
  assert.equal(denied.state, "best-effort");
  const already = await run({ storage: { persisted: async () => true, persist: async () => { throw new Error("must not ask again"); } } });
  assert.equal(already.state, "persistent");
  assert.equal((await run({})).state, "unsupported");
  assert.equal((await run({ storage: { persisted: async () => false, persist: async () => { throw new Error("blocked"); } } })).state, "unknown");
}
assert.match(appInit, /queueTask\("durable-storage"/, "startup requests persistent storage off the critical path");
assert.match(storageUi, /getDurableStorageStatus\(\)/, "Storage Information reports whether data is protected");

console.log("media unreadable blob contract passed");
