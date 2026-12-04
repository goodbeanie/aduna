const assert = require('assert');
const P = require('./channelperms');

const server = () => ({
  ownerId: 'own', everyone: [], memberRoles: { mod: ['m'], vip: ['v'], both: ['m', 'v'], boss: ['a'] },
  roles: [{ id: 'a', perms: ['administrator'] }, { id: 'm', perms: ['manageRoles', 'manageMessages'] }, { id: 'v', perms: [] }],
  channels: [],
});
const s = server();
const open = { id: '1' };
const secret = { id: '2', overwrites: { everyone: { allow: [], deny: ['viewChannel'] }, v: { allow: ['viewChannel'], deny: [] } } };

assert.ok(P.allows(s, open, 'pleb', 'sendMessages'));
assert.ok(!P.allows(s, open, 'pleb', 'manageMessages'));
assert.ok(P.allows(s, open, 'mod', 'manageMessages'));
assert.ok(!P.canView(s, secret, 'pleb'));
assert.ok(!P.canView(s, secret, 'mod'));
assert.ok(P.canView(s, secret, 'vip'));
assert.ok(P.canView(s, secret, 'own') && P.canView(s, secret, 'boss'));
assert.strictEqual(P.channelPerms(s, secret, 'pleb').size, 0);

// allow on one role beats deny on another
const split = { id: '3', overwrites: { m: { allow: [], deny: ['sendMessages'] }, v: { allow: ['sendMessages'], deny: [] } } };
assert.ok(!P.allows(s, split, 'mod', 'sendMessages'));
assert.ok(P.allows(s, split, 'both', 'sendMessages'));

const news = { id: '4', type: 'announcements' };
assert.ok(!P.allows(s, news, 'pleb', 'sendMessages'));
assert.ok(P.allows(s, { ...news, overwrites: { v: { allow: ['sendMessages'], deny: [] } } }, 'vip', 'sendMessages'));

// the newer permissions are open by default and can be taken away per role
for (const p of ['attachFiles', 'sendVoiceMessages', 'sendGifs', 'sendStickers', 'createPolls', 'mentionMembers']) assert.ok(P.allows(s, open, 'pleb', p), p + ' is on by default');
assert.ok(!P.allows(s, { id: '6', overwrites: { everyone: { allow: [], deny: ['mentionMembers'] } } }, 'pleb', 'mentionMembers'));
assert.ok(P.allows(s, { id: '6', overwrites: { everyone: { allow: [], deny: ['mentionMembers'] } } }, 'boss', 'mentionMembers'), 'administrators skip overwrites');
assert.ok(!P.allows(s, { id: '7', overwrites: { everyone: { allow: [], deny: ['createPolls'] } } }, 'pleb', 'createPolls'));
// voice messages used to belong to Attach files: denying that still blocks them, unless Send voice messages is set on purpose
const noFiles = { id: '8', overwrites: { everyone: { allow: [], deny: ['attachFiles'] } } };
assert.ok(!P.allows(s, noFiles, 'pleb', 'attachFiles') && !P.allows(s, noFiles, 'pleb', 'sendVoiceMessages'));
assert.ok(P.allows(s, { id: '8', overwrites: { everyone: { allow: ['sendVoiceMessages'], deny: ['attachFiles'] } } }, 'pleb', 'sendVoiceMessages'));
assert.ok(!P.allows(s, { id: '9', overwrites: { everyone: { allow: [], deny: ['sendVoiceMessages'] } } }, 'pleb', 'sendVoiceMessages') && P.allows(s, { id: '9', overwrites: { everyone: { allow: [], deny: ['sendVoiceMessages'] } } }, 'pleb', 'attachFiles'));
assert.deepStrictEqual(P.change(s, open, 'v', { deny: ['sendGifs', 'sendStickers'] }, { uid: 'mod', owner: false, belowMe: (id) => id === 'v' }).value, { v: { allow: [], deny: ['sendGifs', 'sendStickers'] } });

const editor = { uid: 'mod', owner: false, belowMe: (id) => id === 'v' };
const deny = { deny: ['viewChannel'] };
assert.strictEqual(P.change(s, open, 'a', deny, editor).status, 403);
assert.match(P.change(s, open, 'everyone', deny, editor).error, /your own access/);
assert.deepStrictEqual(P.change(s, open, 'v', deny, editor).value, { v: { allow: [], deny: ['viewChannel'] } });
assert.strictEqual(P.change(s, open, 'v', { allow: ['mentionEveryone'] }, editor).status, 403);
assert.strictEqual(P.change(s, open, 'v', { allow: ['connect'] }, editor).status, 400);
assert.strictEqual(P.change(s, open, 'v', { allow: ['viewChannel'], deny: ['viewChannel'] }, editor).status, 400);
assert.strictEqual(P.change(s, secret, 'nope', {}, editor).status, 404);

const c = { id: '5', overwrites: { v: { allow: ['manageMessages'], deny: [] } } };
assert.ok(P.grantsPower({ channels: [c] }, 'v'));
P.dropRole(c, 'v');
assert.strictEqual(c.overwrites, undefined);

const all = [{ id: 'a' }, { id: 'hidden', categoryId: 'k' }, { id: 'b' }];
assert.deepStrictEqual(P.mergeLayout(all, new Set(['a', 'b']), [{ id: 'b', categoryId: null }, { id: 'a', categoryId: null }]).map((x) => x.id), ['b', 'a', 'hidden']);

console.log('channelperms ok');
