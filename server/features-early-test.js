// Who can use Posts, without a database: node server/features-early-test.js
const assert = require('assert');
const F = require('./features');

const ID = 'social-posts';
const none = {};
const published = { r1: { status: 'public', features: [ID] } };
const draft = { r1: { status: 'draft', features: [ID] } };
// enabled(releases, id, creator, only, early, staff)
const can = (releases, who) => F.enabled(releases, ID, !!who.creator, null, !!who.early, !!who.staff);

assert.ok(F.REGISTRY.find((f) => f.id === ID).early, 'posts is open to early access people');
assert.strictEqual(can(none, {}), false, 'an ordinary account has nothing');
assert.strictEqual(can(none, { creator: true }), true, 'a creator tests it');
assert.strictEqual(can(none, { early: true }), true, 'early access people have it before the release');
assert.strictEqual(can(draft, { early: true }), true);
assert.strictEqual(can(draft, { staff: true }), false, 'a draft release does not open it to moderators yet');

assert.strictEqual(can(published, { staff: true }), true, 'moderators and admins have it once the release is published');
assert.strictEqual(can(published, { creator: true }), true);
assert.strictEqual(can(published, { early: true }), true);
assert.strictEqual(can(published, {}), false, 'everyone else stays closed out');

assert.deepStrictEqual(F.forUser(published, false, null, true, false), { [ID]: 'live' });
assert.deepStrictEqual(F.forUser(none, false, null, true, false), { [ID]: 'early' });
assert.deepStrictEqual(F.forUser(published, false, null, false, false), {}, 'an ordinary account is told nothing');

console.log('features early access: all good');
