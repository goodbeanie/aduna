// Chat history paging, shared by App.jsx (channels and DMs) and useGroups.js (groups). The server side is server/history.js.
//
// A chat opens with its newest PAGE messages. Scrolling to the top asks for the page before the oldest message held
// (?before=<createdAt>&beforeId=<id>), and leaving the chat trims it back to the newest PAGE, so a long scroll-back does not
// stay in memory. Search loads the whole chat, SEARCH_PAGE at a time, and that is trimmed the same way when you leave.
export const PAGE = 100;
export const SEARCH_PAGE = 500;

// the same order as the server: by time, then by id
const order = (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// "?before=...&beforeId=...&limit=..." for the page older than everything in `list`; "" (the newest page) for an empty list
export function olderQuery(list, limit = PAGE) {
  let oldest = null;
  for (const m of list || []) if (m && m.id && (!oldest || order(m, oldest) < 0)) oldest = m;
  const p = new URLSearchParams({ limit: String(limit) });
  if (oldest) { p.set('before', String(oldest.createdAt || 0)); p.set('beforeId', oldest.id); }
  return '?' + p.toString();
}

// the newest `keep` messages of `list`, in time order, and the ids of the ones that were dropped
export function keepNewest(list, keep = PAGE) {
  if (!list || list.length <= keep) return { list, dropped: [] };
  const sorted = list.slice().sort(order);
  const cut = sorted.length - keep;
  return { list: sorted.slice(cut), dropped: sorted.slice(0, cut).map((m) => m.id) };
}
