import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFile(new URL(file, `file://${root}/`), "utf8");
const [outbox, images, clips, cloud] = await Promise.all([
  read("js/media-upload-outbox.js"),
  read("js/play-images.js"),
  read("js/play-clips.js"),
  read("js/cloud-sync.js"),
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

console.log("media unreadable blob contract passed");
