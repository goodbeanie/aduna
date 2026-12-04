// Per-channel permissions. channel.overwrites = { everyone | roleId: { allow: [perm], deny: [perm] } }; anything in neither list
// follows the server permissions. Order: server permissions, then the @everyone overwrite, then all of the member's role overwrites
// together (allow beats deny). Owners, co-owners and administrators skip overwrites. client/src/perms.js mirrors this.
const TEXT = ['viewChannel', 'sendMessages', 'attachFiles', 'sendVoiceMessages', 'sendGifs', 'sendStickers', 'addReactions', 'createPolls', 'mentionMembers', 'mentionEveryone', 'manageMessages'];
const PERMS = [...TEXT, 'connect'];
// Everyone has these in a channel until an overwrite says otherwise (sendMessages and the two powers below are worked out separately).
const OPEN = ['viewChannel', 'attachFiles', 'sendVoiceMessages', 'sendGifs', 'sendStickers', 'addReactions', 'createPolls', 'mentionMembers', 'connect'];
const BY_TYPE = { text: TEXT, announcements: TEXT, voice: ['viewChannel', 'connect'] };
const permsFor = (channel) => BY_TYPE[channel.type || 'text'] || ['viewChannel'];

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function isAdmin(server, uid) {
  if (uid === server.ownerId || (server.coOwners || []).includes(uid)) return true;
  if ((server.everyone || []).includes('administrator')) return true;
  const held = (server.memberRoles || {})[uid] || [];
  return (server.roles || []).some((r) => held.includes(r.id) && r.perms.includes('administrator'));
}

function serverPerms(server, uid) {
  const held = (server.memberRoles || {})[uid] || [];
  const set = new Set(server.everyone || []);
  for (const r of server.roles || []) if (held.includes(r.id)) for (const p of r.perms) set.add(p);
  return set;
}

function channelPerms(server, channel, uid) {
  if (isAdmin(server, uid)) return new Set(PERMS);
  const base = serverPerms(server, uid);
  const set = new Set(OPEN);
  if (channel.type !== 'announcements' || base.has('postAnnouncements')) set.add('sendMessages');
  for (const p of ['mentionEveryone', 'manageMessages']) if (base.has(p)) set.add(p);
  const ow = channel.overwrites;
  const said = new Set(); // permissions some overwrite that applies to this person mentions (allow or deny)
  if (ow) {
    const apply = (list) => {
      for (const o of list) for (const p of o.deny) { set.delete(p); said.add(p); }
      for (const o of list) for (const p of o.allow) { set.add(p); said.add(p); }
    };
    if (ow.everyone) apply([ow.everyone]);
    const roleIds = new Set((server.roles || []).map((r) => r.id));
    apply(((server.memberRoles || {})[uid] || []).filter((id) => roleIds.has(id) && own(ow, id)).map((id) => ow[id]));
  }
  // Voice messages used to be part of Attach files, so a channel that took Attach files away keeps blocking them until someone sets Send voice messages on purpose.
  if (!said.has('sendVoiceMessages') && !set.has('attachFiles')) set.delete('sendVoiceMessages');
  return set.has('viewChannel') ? set : new Set();
}

const allows = (server, channel, uid, perm) => channelPerms(server, channel, uid).has(perm);
const canView = (server, channel, uid) => !channel.overwrites || allows(server, channel, uid, 'viewChannel');
const restrictsView = (server) => (server.channels || []).some((c) => Object.values(c.overwrites || {}).some((o) => o.deny.includes('viewChannel')));

// Checks one target's new overwrite. Returns { value } (the channel's whole overwrites object, or null when empty) or { error, status }.
// editor = { uid, owner, belowMe(roleId) }
function change(server, channel, target, body, editor) {
  const fail = (error, status = 400) => ({ error, status });
  if (target !== 'everyone' && !(server.roles || []).some((r) => r.id === target)) return fail('Role not found', 404);
  const valid = permsFor(channel);
  const list = (v) => (v === undefined ? [] : Array.isArray(v) && v.every((p) => valid.includes(p)) ? [...new Set(v)] : null);
  const allow = list(body?.allow), deny = list(body?.deny);
  if (!allow || !deny) return fail('Unknown permission');
  if (allow.some((p) => deny.includes(p))) return fail('A permission cannot be both allowed and denied');
  if (target !== 'everyone' && !editor.belowMe(target)) return fail('That role is above your own', 403);
  const before = channel.overwrites?.[target] || { allow: [], deny: [] };
  const state = (o, p) => (o.allow.includes(p) ? 1 : o.deny.includes(p) ? -1 : 0);
  const mine = channelPerms(server, channel, editor.uid);
  if (!editor.owner && valid.some((p) => state(before, p) !== state({ allow, deny }, p) && !mine.has(p))) return fail('You can only change permissions you have in this channel', 403);
  const next = { ...(channel.overwrites || {}) };
  if (allow.length || deny.length) next[target] = { allow, deny }; else delete next[target];
  const value = Object.keys(next).length ? next : null;
  if (!allows(server, { ...channel, overwrites: value }, editor.uid, 'viewChannel')) return fail('That would remove your own access to this channel');
  return { value };
}

function dropRole(channel, roleId) {
  if (!channel.overwrites || !own(channel.overwrites, roleId)) return;
  delete channel.overwrites[roleId];
  if (!Object.keys(channel.overwrites).length) delete channel.overwrites;
}

// true when some channel gives this role moderation or announcement powers, so members must not be able to pick it for themselves
const grantsPower = (server, roleId) => (server.channels || []).some((c) => {
  const allow = c.overwrites?.[roleId]?.allow || [];
  return allow.includes('manageMessages') || allow.includes('mentionEveryone') || (c.type === 'announcements' && allow.includes('sendMessages'));
});

// A drag-and-drop from someone who cannot see every channel lists only the ones they see. The rest keep their category and
// stay behind the channel they followed before.
function mergeLayout(all, visibleIds, moved) {
  const out = moved.slice();
  let prev = null;
  for (const c of all) {
    if (!visibleIds.has(c.id)) out.splice(prev ? out.findIndex((x) => x.id === prev) + 1 : 0, 0, { id: c.id, categoryId: c.categoryId || null });
    prev = c.id;
  }
  return out;
}

module.exports = { PERMS, permsFor, channelPerms, allows, canView, restrictsView, change, dropRole, grantsPower, mergeLayout };
