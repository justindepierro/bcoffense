/** Keep notification work fenced to the account that initiated it on the device. */
export function matchesExpectedNotificationAccount(request, session) {
  const actor = request.headers.get("X-BC-Expected-Actor");
  const team = request.headers.get("X-BC-Expected-Team");
  // Old app shells did not supply the optional account fence.
  if (actor === null && team === null) return true;
  return actor === (session.d1UserId || session.username) && team === session.teamId;
}
