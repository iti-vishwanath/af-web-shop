// When should the S2S transport send a /visits call? (The Web SDK does this by itself on page load.)
// AppsFlyer expects a visit before any event from the same user, otherwise events are classified organic.
//
//   every-page    every route change
//   landing-only  once per page load
//   session       first time ever, then again after `sessionMinutes` without activity (default 30)
//
// `lastActivityAt` is persisted by the caller (any page view or event refreshes it).

export function shouldSendVisit({ policy, lastActivityAt, now, sessionMinutes = 30, sentThisLoad = false }) {
  if (policy === 'every-page') return true;
  if (policy === 'landing-only') return !sentThisLoad;
  if (!lastActivityAt) return true;
  return now - lastActivityAt >= sessionMinutes * 60 * 1000;
}
