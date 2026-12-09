// Links to Aduna's own pages: a post (/posts/<id>), a person's posts (/posts/u/<id>) and a server invite (/invite/<code>).
// A post link typed into a chat gets a card (Chat.jsx), and pressing any of them opens the page inside the app (App.jsx) instead of a browser tab.
const HOSTS = ['aduna.dpdns.org'];
const POST = /^\/posts\/([A-Za-z0-9_-]{1,64})\/?$/;
const PROFILE = /^\/posts\/u\/([^/]{1,64})\/?$/;
const INVITE = /^\/invite\/([a-z0-9_-]{3,32})\/?$/i;
const PAGES = new Set(['analytics']); // /posts/<word> addresses that are pages of their own, not a post

// { kind: 'post', id } | { kind: 'profile', id } | { kind: 'invite', code } for an address on this site, otherwise null
export function adunaLink(href) {
  let u;
  try { u = new URL(href, location.href); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.host.toLowerCase();
  if (host !== location.host.toLowerCase() && !HOSTS.includes(host)) return null;
  let m = POST.exec(u.pathname);
  if (m) return PAGES.has(m[1]) ? null : { kind: 'post', id: m[1] };
  m = PROFILE.exec(u.pathname);
  if (m) { try { return { kind: 'profile', id: decodeURIComponent(m[1]) }; } catch { return null; } }
  m = INVITE.exec(u.pathname);
  return m ? { kind: 'invite', code: m[1].toLowerCase() } : null;
}

// Ids of the post links in a piece of message text (at most `max`). Like link cards, none inside code and none written as <https://...>.
export function postIdsIn(text, max = 3) {
  const plain = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/<https?:\/\/[^\s>]+>/gi, ' ');
  const out = [];
  for (let m of plain.match(/https?:\/\/[^\s<>]+/gi) || []) {
    m = m.replace(/[.,;:!?)"'\]*_~|]+$/, '');
    const l = adunaLink(m);
    if (l && l.kind === 'post' && !out.includes(l.id)) out.push(l.id);
    if (out.length >= max) break;
  }
  return out;
}
