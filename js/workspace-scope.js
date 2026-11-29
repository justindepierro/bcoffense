// A document keeps one storage namespace for its lifetime. Old app tabs can
// continue saving their own season without overwriting a newly opened season.
(function () {
  const url = new URL(location.href);
  const teamId = url.searchParams.get("seasonTeam");
  const seasonId = url.searchParams.get("seasonId");
  function validPart(value, limit) {
    return typeof value === "string" && value.length > 0 && value.length <= limit &&
      value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
  }
  function validOrigin(value) {
    return value && validPart(value.teamId, 160) && validPart(value.seasonId, 512);
  }
  if ((teamId !== null || seasonId !== null) &&
      (!validOrigin({ teamId, seasonId }) || url.searchParams.getAll("seasonTeam").length !== 1 ||
        url.searchParams.getAll("seasonId").length !== 1)) {
    throw new Error("The season workspace address is invalid. Open the app's main address and sign in again.");
  }
  const origin = teamId === null ? null : Object.freeze({ teamId, seasonId });
  const suffix = origin ? `:season-v1:${encodeURIComponent(teamId)}:${encodeURIComponent(seasonId)}` : "";
  let navigating = false;
  window.addEventListener("beforeunload", () => {
    if (!navigating) return;
    // A cancelled navigation keeps this document and its original namespace.
    setTimeout(() => { navigating = false; }, 0);
  });
  function address(value) {
    if (value !== null && !validOrigin(value)) throw new Error("A verified team and season are required.");
    const next = new URL(location.href);
    next.searchParams.delete("seasonTeam");
    next.searchParams.delete("seasonId");
    if (value) {
      next.searchParams.set("seasonTeam", value.teamId);
      next.searchParams.set("seasonId", value.seasonId);
    }
    return next.href;
  }
  window.workspaceScope = Object.freeze({
    origin,
    get navigating() { return navigating; },
    key: (key) => suffix ? `_bc${suffix}:${key}` : key,
    databaseName: (name) => `${name}${suffix}`,
    matches: (value) => Boolean(origin && value && origin.teamId === value.teamId && origin.seasonId === value.seasonId),
    address,
    assertWritable() {
      if (navigating) throw new Error("The next season is opening. This tab's saved work has been retained.");
    },
    enter(value) {
      const next = address(value);
      if (next === location.href) return;
      navigating = true;
      try {
        location.replace(next);
      } catch (error) {
        navigating = false;
        throw error;
      }
    },
  });
})();
