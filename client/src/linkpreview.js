// Link previews: the card under a message with a link (title, description, picture; a YouTube link gets the video's thumbnail).
// Only messages in server channels. The browser asks the server by MESSAGE ID, a few at a time, and never sends an address of its own, so this cannot make
// the server fetch anything but a link already in a message the person can read (server/index.js, "link previews"). Direct messages and groups are
// end-to-end encrypted and are never sent anywhere. Answers are remembered for this visit.
import { useEffect, useState } from 'react';
import { api } from './api.js';

const answers = new Map(); // `${id}:${editedAt}` -> [{ url, site, title, description, image, video }], [] when there is nothing to show
const waiting = new Map(); // key -> the redraw functions of the messages waiting for it
const queue = new Map();   // channelId -> Map(id -> key)
const MAX_BATCH = 20, MAX_ANSWERS = 1500;
let timer = 0, pausedUntil = 0; // the server said "slow down" or failed: leave it alone for a minute

const SUPPRESSED = /<https?:\/\/[^\s>]+>/gi; // <https://...> is the way to say "no card, please"
const HAS_LINK = /https?:\/\/[^\s<>]+/i;

function answer(key, value) {
  if (answers.size >= MAX_ANSWERS) answers.delete(answers.keys().next().value); // the oldest goes first
  answers.set(key, value);
  const fns = waiting.get(key);
  if (fns) { fns.forEach((f) => f()); waiting.delete(key); }
}

async function send(channelId, list) {
  try {
    const r = await api('/channels/' + channelId + '/embeds', { method: 'POST', body: { ids: list.map((x) => x.id) } });
    for (const { id, key } of list) answer(key, (r.embeds && r.embeds[id]) || []); // a message the server made no card for gets [] so it is not asked again
  } catch { pausedUntil = Date.now() + 60_000; }
}

function flush() {
  timer = 0;
  const jobs = [...queue];
  queue.clear();
  for (const [channelId, items] of jobs) {
    const list = [...items].map(([id, key]) => ({ id, key }));
    for (let i = 0; i < list.length; i += MAX_BATCH) send(channelId, list.slice(i, i + MAX_BATCH));
  }
}

// The cards of one message, or null while they are not known yet. `on` is false in direct messages and groups.
export function useLinkCards(m, on) {
  const key = on && m.channelId && !m.system && typeof m.content === 'string' && HAS_LINK.test(m.content.replace(SUPPRESSED, ' ')) ? m.id + ':' + (m.editedAt || 0) : '';
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!key || answers.has(key) || Date.now() < pausedUntil) return undefined;
    const fn = () => redraw((n) => n + 1);
    if (!waiting.has(key)) waiting.set(key, new Set());
    waiting.get(key).add(fn);
    if (!queue.has(m.channelId)) queue.set(m.channelId, new Map());
    queue.get(m.channelId).set(m.id, key);
    if (!timer) timer = setTimeout(flush, 250); // messages that appear together go out together
    return () => {
      const fns = waiting.get(key);
      if (fns) { fns.delete(fn); if (!fns.size) waiting.delete(key); }
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return key ? answers.get(key) || null : null;
}
