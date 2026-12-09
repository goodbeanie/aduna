'use strict';
// One page of a chat's history, shared by the three history routes (channels and DMs in index.js, groups in groups.js).
//
// The app first asks with no cursor and gets the newest `limit` messages. When you scroll to the top it asks again with
// ?before=<createdAt>&beforeId=<id> of the oldest message it holds and gets the page before that, until `more` is false.
// Search asks the same way with limit=500 until it has the whole chat. Ties on createdAt are broken by id, so a page
// boundary never skips (or repeats) a message sent in the same millisecond; the app picks its oldest message the same way.
const DEFAULT = 100, MAX = 500;

const order = (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function historyPage(list, query = {}) {
  const limit = Math.min(MAX, Math.max(1, Math.floor(Number(query.limit)) || DEFAULT));
  const before = query.before === undefined || query.before === '' ? NaN : Number(query.before);
  const beforeId = typeof query.beforeId === 'string' ? query.beforeId : '';
  const sorted = list.slice().sort(order);
  const older = Number.isFinite(before)
    ? sorted.filter((m) => (m.createdAt || 0) < before || ((m.createdAt || 0) === before && beforeId !== '' && m.id < beforeId))
    : sorted;
  return { messages: older.slice(-limit), more: older.length > limit };
}

module.exports = { historyPage, order, DEFAULT, MAX };
