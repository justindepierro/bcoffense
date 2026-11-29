function cleanIdentity(value) {
  return String(value == null ? "" : value).trim().slice(0, 512);
}

export function stablePlaySourceId(play) {
  if (play?.seasonMediaIsolated === true) return cleanIdentity(play.mediaId);
  return [play?.playbookId, play?.sourcePlayId, play?.originalPlayId, play?.id]
    .map(cleanIdentity)
    .find(Boolean) || "";
}

export function mediaIdForPlay(play) {
  const current = cleanIdentity(play?.mediaId);
  if (current) return current;
  if (play?.seasonMediaIsolated === true) return "";
  const sourceId = stablePlaySourceId(play);
  return sourceId ? `play:${sourceId}` : "";
}
