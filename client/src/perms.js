// Roles and permissions, mirrored from server/index.js (the server repeats every check; this only decides what to show).
// server.roles is ordered highest first, server.everyone is what every member can do, server.memberRoles is { userId: [roleId] }.
// server.ownerId is the owner; server.coOwners is [userId] of members the owner named to share the running of the server.
export const PERMS = [
  { id: 'administrator', label: 'Administrator', desc: 'Has every permission. Give this out carefully.', danger: true },
  { id: 'manageServer', label: 'Manage server', desc: 'Change the name, icon, banner, theme, tags and invite link.' },
  { id: 'manageRoles', label: 'Manage roles', desc: 'Create and edit roles below their own, and give them to members.' },
  { id: 'manageChannels', label: 'Manage channels', desc: 'Create, rename, reorder and delete channels and categories (right-click them), and edit rules.' },
  { id: 'manageMessages', label: 'Manage messages', desc: "Delete other people's messages." },
  { id: 'kickMembers', label: 'Kick members', desc: 'Remove members from the server. They can rejoin with the invite link.' },
  { id: 'mentionEveryone', label: 'Mention @everyone', desc: 'Notify the whole server with @everyone.' },
  { id: 'postAnnouncements', label: 'Post announcements', desc: 'Post in announcement channels.' },
];
const ALL = PERMS.map((p) => p.id);

// the owner, or one of the owner's co-owners: both have every permission and sit above every role
export const isCoOwner = (server, uid) => !!server && !!uid && Array.isArray(server.coOwners) && server.coOwners.includes(uid);
export const isOwner = (server, uid) => !!server && !!uid && (uid === server.ownerId || isCoOwner(server, uid));

export function permsOf(server, uid) {
  if (!server || !uid) return new Set();
  if (isOwner(server, uid)) return new Set(ALL);
  const set = new Set(server.everyone || []);
  for (const r of heldRoles(server, uid)) for (const p of r.perms) set.add(p);
  return set.has('administrator') ? new Set(ALL) : set;
}
export const can = (server, uid, perm) => permsOf(server, uid).has(perm);

// the member's roles, highest first
export function heldRoles(server, uid) {
  const ids = (server?.memberRoles || {})[uid] || [];
  return (server?.roles || []).filter((r) => ids.includes(r.id));
}
// 0 = top role, larger = lower; -1 = owner or co-owner; Infinity = no role
export function rankOf(server, uid) {
  if (isOwner(server, uid)) return -1;
  const ids = (server.memberRoles || {})[uid] || [];
  const idx = (server.roles || []).map((r, i) => (ids.includes(r.id) ? i : -1)).filter((i) => i >= 0);
  return idx.length ? Math.min(...idx) : Infinity;
}
// may this person change this role (it sits strictly below their top role)?
export const belowMe = (server, uid, roleId) => isOwner(server, uid) || (server.roles || []).findIndex((r) => r.id === roleId) > rankOf(server, uid);

// the name colour a member's top coloured role gives them (undefined = their own accent colour)
export const roleColorOf = (server, uid) => heldRoles(server, uid).find((r) => r.color)?.color;

// does this person have any server-management power at all (shows "Server settings")? Channels are managed from the channel list instead.
export const canManageAny = (server, uid) => ['manageServer', 'manageRoles', 'kickMembers'].some((p) => can(server, uid, p)) || isOwner(server, uid);

// per-channel permissions, mirrored from server/channelperms.js
export const CHANNEL_PERMS = [
  { id: 'viewChannel', label: 'View channel', desc: 'See the channel and read what is in it.' },
  { id: 'sendMessages', label: 'Send messages', desc: 'Post messages in this channel.', text: true },
  { id: 'attachFiles', label: 'Attach files', desc: 'Upload photos, videos and other files.', text: true },
  { id: 'sendVoiceMessages', label: 'Send voice messages', desc: 'Record and send voice notes.', text: true },
  { id: 'sendGifs', label: 'Send GIFs', desc: 'Pick and send GIFs from the GIF search.', text: true },
  { id: 'sendStickers', label: 'Send stickers', desc: 'Send stickers from the packs they own.', text: true },
  { id: 'addReactions', label: 'Add reactions', desc: 'React to messages with emoji.', text: true },
  { id: 'createPolls', label: 'Create polls and wheels', desc: 'Start polls and spin-the-wheel in this channel.', text: true },
  { id: 'mentionMembers', label: 'Mention members', desc: 'Ping people with @name. Without it, @name is plain text.', text: true },
  { id: 'mentionEveryone', label: 'Mention @everyone', desc: 'Notify everyone with @everyone.', text: true },
  { id: 'manageMessages', label: 'Manage messages', desc: "Delete and pin other people's messages here.", text: true },
  { id: 'connect', label: 'Connect', desc: 'Join this voice channel.', voice: true },
];
export const channelPermsFor = (channel) => {
  const type = channel.type || 'text';
  return CHANNEL_PERMS.filter((p) => p.id === 'viewChannel' || (p.text && (type === 'text' || type === 'announcements')) || (p.voice && type === 'voice'));
};
export function channelPerms(server, channel, uid) {
  const base = permsOf(server, uid);
  if (isOwner(server, uid) || base.has('administrator')) return new Set(CHANNEL_PERMS.map((p) => p.id));
  const set = new Set(['viewChannel', 'attachFiles', 'sendVoiceMessages', 'sendGifs', 'sendStickers', 'addReactions', 'createPolls', 'mentionMembers', 'connect']);
  if (channel.type !== 'announcements' || base.has('postAnnouncements')) set.add('sendMessages');
  for (const p of ['mentionEveryone', 'manageMessages']) if (base.has(p)) set.add(p);
  const ow = channel.overwrites;
  const said = new Set();
  if (ow) {
    const apply = (list) => {
      for (const o of list) for (const p of o.deny) { set.delete(p); said.add(p); }
      for (const o of list) for (const p of o.allow) { set.add(p); said.add(p); }
    };
    if (ow.everyone) apply([ow.everyone]);
    apply(heldRoles(server, uid).map((r) => ow[r.id]).filter(Boolean));
  }
  if (!said.has('sendVoiceMessages') && !set.has('attachFiles')) set.delete('sendVoiceMessages'); // voice messages used to be part of Attach files
  return set.has('viewChannel') ? set : new Set();
}

// The member list, grouped like Discord: the owner, the co-owners and then each role (highest first) list their members who are online,
// then everyone else who is online, then everyone offline (offline people keep their role colour on their name).
// `textOf(member)` is what `q` is matched against (name and username).
export function memberGroups(server, members, isOnline, textOf, q) {
  const needle = String(q || '').trim().toLowerCase();
  const list = needle ? members.filter((m) => textOf(m).toLowerCase().includes(needle)) : members;
  const groups = [], placed = new Set();
  const take = (key, label, color, pick) => {
    const items = list.filter((m) => !placed.has(m.id) && isOnline(m.id) && pick(m));
    if (!items.length) return;
    items.forEach((m) => placed.add(m.id));
    groups.push({ key, label, color, items });
  };
  take('owner', 'Owner', null, (m) => m.id === server.ownerId);
  take('coowners', 'Co-owners', null, (m) => isCoOwner(server, m.id));
  (server.roles || []).forEach((r, i) => take('r:' + r.id, r.name, r.color || null, (m) => rankOf(server, m.id) === i));
  take('online', 'Online', null, () => true);
  const off = list.filter((m) => !placed.has(m.id));
  if (off.length) groups.push({ key: 'offline', label: 'Offline', color: null, items: off, off: true });
  return { groups, total: list.length };
}
