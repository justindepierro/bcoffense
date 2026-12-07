import { detectImageContentType, sha256Hex } from "./image-media.js";

export const DIAGRAM_PREVIEW_MAX_BYTES = 32 * 1024;
export const DIAGRAM_PREVIEW_TYPES = new Set(["image/webp", "image/png"]);
const DIAGRAM_PREVIEW_DIMENSION = 192;

// Preview keys are separate from canonical diagram inventory, recovery and
// season retention. The immutable source identity and transform version are
// both part of the derivative key. No caller supplies a raw R2 key.
export async function diagramPreviewKey(teamId, mediaId, { version, checksum }) {
  const source = new TextEncoder().encode(JSON.stringify([teamId, mediaId, version, checksum]));
  return `diagram-previews/thumb192-v1/${await sha256Hex(source)}`;
}

function isPreviewDimension(width, height) {
  return width > 0 && height > 0 && width <= DIAGRAM_PREVIEW_DIMENSION && height <= DIAGRAM_PREVIEW_DIMENSION;
}

function isPngDiagramPreview(bytes, view) {
  if (bytes.length < 57 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      !isPreviewDimension(view.getUint32(16), view.getUint32(20)) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1) return false;
  let hasImage = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const chunk = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    offset += size + 12;
    if (offset > bytes.length || ["IHDR", "acTL", "fcTL", "fdAT"].includes(chunk)) return false;
    if (chunk === "IDAT" && size) hasImage = true;
    if (chunk === "IEND") return hasImage && size === 0 && offset === bytes.length;
  }
  return false;
}

// Check the WebP image frame and the declared canvas because a small encoded
// body can expand to an unexpectedly large image.
function isWebPDiagramPreview(bytes, view) {
  if (view.getUint32(4, true) + 8 !== bytes.length) return false;
  let hasImage = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunk = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > bytes.length || chunk === "ANIM" || chunk === "ANMF") return false;
    if (chunk === "VP8X") {
      if (size !== 10 || bytes[start] & 2) return false;
      const read24 = (index) => bytes[index] + bytes[index + 1] * 256 + bytes[index + 2] * 65536;
      if (!isPreviewDimension(read24(start + 4) + 1, read24(start + 7) + 1)) return false;
    } else if (chunk === "VP8 ") {
      if (hasImage || size < 10 || bytes[start + 3] !== 0x9d || bytes[start + 4] !== 0x01 || bytes[start + 5] !== 0x2a ||
          !isPreviewDimension(view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff)) return false;
      hasImage = true;
    } else if (chunk === "VP8L") {
      if (hasImage || size < 5 || bytes[start] !== 0x2f) return false;
      const dimensions = view.getUint32(start + 1, true);
      if (!isPreviewDimension((dimensions & 0x3fff) + 1, ((dimensions >>> 14) & 0x3fff) + 1)) return false;
      hasImage = true;
    }
  }
  return hasImage && offset === bytes.length;
}

export function isDiagramPreview(bytes, type) {
  if (bytes.length < 25 || bytes.length > DIAGRAM_PREVIEW_MAX_BYTES ||
      !DIAGRAM_PREVIEW_TYPES.has(type) || detectImageContentType(bytes) !== type) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return type === "image/png" ? isPngDiagramPreview(bytes, view) : isWebPDiagramPreview(bytes, view);
}
