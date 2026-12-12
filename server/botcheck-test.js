// The botting check on /admin: node server/botcheck-test.js (needs TEST_DATABASE_URL like the other DB tests)
const assert = require('assert');
const { cleanup } = require('./test-env');
process.env.RESEND_API_KEY = 're_test_not_real'; // verification on (NODE_ENV=test keeps mail in mailer.outbox), so two addresses of one mailbox can both sign up
process.env.ADMIN_USERNAMES = 'bc_admin';        // read when the server module loads, so set first
const mailer = require('./mailer');
const { httpServer, ready } = require('./index');
const store = require('./db');

let base;
const blob = { salt: 'a', iv: 'b', data: 'c' };
const jar = () => ({ cookie: '' });
async function signup(j, username, extra = {}) {
  const r = await fetch(base + '/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(j.cookie ? { Cookie: j.cookie } : {}) },
    body: JSON.stringify({ username, password: 'password123', publicKey: 'k', encPrivKey: blob, ...extra }),
  });
  for (const c of r.headers.getSetCookie()) if (c.startsWith('aduna_device=')) j.cookie = c.split(';')[0];
  const body = await r.json();
  assert.strictEqual(r.status, 200, 'sign-up ' + username + ': ' + JSON.stringify(body));
  return body;
}
const call = async (p, token) => {
  const r = await fetch(base + '/api' + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  return { status: r.status, raw: await r.text() };
};
const step = (m) => console.log('✓', m);
const names = (g) => g.people.map((u) => u.username).sort();
const find = (groups, kind, who) => groups.find((g) => g.kind === kind && JSON.stringify(names(g)) === JSON.stringify(who.slice().sort()));

(async () => {
  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://127.0.0.1:' + httpServer.address().port;

  // the admin proves its address
  const mark = mailer.outbox.length;
  const adm = await signup(jar(), 'bc_admin', { email: 'bc_admin@example.com' });
  const mail = mailer.outbox.slice(mark).find((x) => x.to === 'bc_admin@example.com');
  const code = mail && (/\b(\d{6})\b/.exec(mail.subject) || [])[1];
  const v = await fetch(base + '/api/me/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adm.token }, body: JSON.stringify({ code }) });
  assert.strictEqual(v.status, 200, 'verify admin');

  const plain = await signup(jar(), 'bc_plain');
  assert.strictEqual((await call('/admin/botcheck', plain.token)).status, 404, 'not an admin: a plain 404');
  step('only admins can open the botting check');

  // the same browser
  const shared = jar();
  await signup(shared, 'bc_one'); await signup(shared, 'bc_two');
  // the same phone or computer, with fresh cookies each time
  const appId = 'c'.repeat(64);
  await signup(jar(), 'bc_app1', { deviceId: appId }); await signup(jar(), 'bc_app2', { deviceId: appId });
  // two addresses of one mailbox
  await signup(jar(), 'bc_mail1', { email: 'one.box@gmail.com' }); await signup(jar(), 'bc_mail2', { email: 'onebox+shop@gmail.com' });
  // usernames from one name plus numbers
  for (const n of ['coolkid1', 'coolkid2', 'coolkid3']) await signup(jar(), n);
  // the same message from two accounts
  const by = (n) => Object.values(store.db.users).find((u) => u.username === n).id;
  for (const [i, who] of [['1', 'bc_app1'], ['2', 'bc_app2'], ['3', 'bc_app2']]) {
    store.db.messages['bcmsg' + i] = { id: 'bcmsg' + i, channelId: 'c1', authorId: by(who), content: 'Buy cheap followers at example dot com', createdAt: Date.now() };
  }
  store.db.messages.bcscam = { id: 'bcscam', channelId: 'c1', serverId: 's1', authorId: by('coolkid1'), content: 'FREE NITRO giveaway, click the link http://get-nitro.xyz', createdAt: Date.now() };

  let r = await call('/admin/botcheck', adm.token);
  assert.strictEqual(r.status, 200);
  const d = JSON.parse(r.raw);
  assert.ok(find(d.groups, 'browser', ['bc_one', 'bc_two']), 'same browser'); step('accounts from one browser are grouped');
  assert.ok(find(d.groups, 'app', ['bc_app1', 'bc_app2']), 'same app id'); step('accounts with one app device id are grouped, whatever their cookies');
  assert.ok(find(d.groups, 'mailbox', ['bc_mail1', 'bc_mail2']), 'same mailbox'); step('two addresses of one mailbox are grouped');
  assert.ok(find(d.groups, 'names', ['coolkid1', 'coolkid2', 'coolkid3']), 'names'); step('usernames made from one name plus numbers are grouped');
  const rep = d.groups.find((g) => g.kind === 'repeat');
  assert.ok(rep && JSON.stringify(names(rep)) === JSON.stringify(['bc_app1', 'bc_app2']), 'repeated message'); step('the same message from several accounts is grouped');
  assert.ok(d.groups.some((g) => g.kind === 'burst'), 'burst'); step('a run of sign-ups within minutes is grouped');
  assert.ok(!d.groups.some((g) => g.people.some((u) => u.username === 'bc_plain') && g.strength !== 'weak'), 'a lone account is in no strong or medium group');
  const order = { strong: 0, medium: 1, weak: 2 };
  assert.ok(d.groups.every((g, i) => !i || order[d.groups[i - 1].strength] <= order[g.strength]), 'strongest first'); step('strong groups come first');
  const app2 = find(d.groups, 'app', ['bc_app1', 'bc_app2']).people.find((u) => u.username === 'bc_app2');
  assert.strictEqual(app2.messages, 2, 'message count'); step('each person shows how many messages they sent');

  // what the page may never see
  assert.ok(!/deviceKey|appDeviceKey|@gmail|@example|one\.box|onebox/i.test(r.raw), 'no addresses and no ids in the answer'); step('no email address and no device id is sent to the page');
  assert.ok(d.coverage.browser >= 10 && d.coverage.app >= 2, 'coverage'); step('it says how many accounts have each kind of id');

  const sus = d.suspects.find((u) => u.username === 'coolkid1');
  assert.ok(sus && sus.risk === 'medium' && sus.reasons.some((x) => /promo wording/.test(x)) && /FREE NITRO/.test(sus.sample), 'suspect'); step('an account posting scam wording with a link is listed with its reasons and the message');
  assert.ok(!d.suspects.some((u) => ['bc_plain', 'bc_admin', 'bc_one'].includes(u.username)), 'ordinary accounts and admins are not suspects'); step('ordinary accounts and admins are not listed as suspicious');
  assert.strictEqual(find(d.groups, 'names', ['coolkid1', 'coolkid2', 'coolkid3']).people.find((u) => u.username === 'coolkid1').risk, 'medium'); step('a group shows which of its people look suspicious');

  // an admin opening one person sees the start of each stored id and how many other accounts share it
  const det = JSON.parse((await call('/admin/users/' + by('bc_app2'), adm.token)).raw).user;
  const rec = Object.values(store.db.users).find((u) => u.username === 'bc_app2');
  assert.deepStrictEqual(det.device, { browser: rec.deviceKey.slice(0, 16), browserShared: 0, app: rec.appDeviceKey.slice(0, 16), appShared: 1 });
  const none = JSON.parse((await call('/admin/users/' + by('bc_plain'), adm.token)).raw).user;
  assert.deepStrictEqual([none.device.app, none.device.appShared], ['', 0]); step('the person page shows the browser id and app device id, and blank when there is none');

  // deleted accounts drop out
  Object.values(store.db.users).find((u) => u.username === 'bc_two').deleted = true;
  const d2 = JSON.parse((await call('/admin/botcheck', adm.token)).raw);
  assert.ok(!find(d2.groups, 'browser', ['bc_one', 'bc_two']) && !d2.groups.some((g) => g.kind === 'browser'), 'a group of one is no group'); step('a deleted account leaves its group');

  // accounts from one browser are flagged when made within a minute of each other, left alone when made further apart
  const post = async (p, token, body) => { const x = await fetch(base + '/api' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }); return { status: x.status, body: await x.json().catch(() => ({})) }; };
  const quick = jar(), apart = jar(), three = jar(), mid = jar();
  await signup(quick, 'bc_x1'); await signup(quick, 'bc_x2');
  await signup(apart, 'bc_far1'); await signup(apart, 'bc_far2');
  await signup(three, 'bc_t1'); await signup(three, 'bc_t2'); await signup(three, 'bc_t3');
  await signup(mid, 'bc_mid1'); await signup(mid, 'bc_mid2');
  store.db.users[by('bc_far1')].createdAt -= 3 * 86400_000;
  store.db.users[by('bc_t1')].createdAt -= 5 * 86400_000;
  store.db.users[by('bc_mid1')].createdAt -= 10 * 60_000;
  const d3 = JSON.parse((await call('/admin/botcheck', adm.token)).raw);
  const flagged = find(d3.groups, 'browser', ['bc_x1', 'bc_x2']);
  assert.ok(flagged && flagged.deletable && flagged.strength === 'strong' && /within a minute/.test(flagged.title), 'a pair within a minute is flagged');
  assert.ok(!find(d3.groups, 'browser', ['bc_far1', 'bc_far2']), 'a pair made days apart is not flagged');
  assert.ok(!find(d3.groups, 'browser', ['bc_mid1', 'bc_mid2']), 'a pair made ten minutes apart is not flagged');
  step('accounts from one browser are flagged when made within a minute, and left alone when made further apart');
  assert.ok(find(d3.groups, 'browser', ['bc_t2', 'bc_t3']), 'only the two made close together are flagged, the earlier one is left out');
  step('a third account from the same browser is allowed, and only the accounts made close together are flagged');

  // made further apart on one browser, it takes a shared server to be a lead
  assert.ok(!d3.groups.some((g) => g.kind === 'together'), 'no shared server, no lead');
  store.db.servers.bcsrv = { id: 'bcsrv', name: 'bcsrv', members: [by('bc_far1'), by('bc_far2')] };
  const d4 = JSON.parse((await call('/admin/botcheck', adm.token)).raw);
  const together = find(d4.groups, 'together', ['bc_far1', 'bc_far2']);
  assert.ok(together && together.strength === 'medium' && !together.deletable, 'same browser and same server is a medium lead with no delete button');
  delete store.db.servers.bcsrv;
  step('accounts from one browser made far apart are a medium lead when they are in the same server');

  // deleting the flagged pair
  assert.strictEqual((await post('/admin/botcheck/delete', plain.token, { ids: [by('bc_x1')] })).status, 404, 'only admins');
  assert.strictEqual((await post('/admin/botcheck/delete', adm.token, { ids: [] })).status, 400, 'something has to be picked');
  const x1 = by('bc_x1'), x2 = by('bc_x2');
  let del = await post('/admin/botcheck/delete', adm.token, { ids: [x1, x2, adm.user.id] });
  assert.deepStrictEqual([del.status, del.body.deleted, del.body.skipped], [200, 2, 1], 'the pair goes, the admin is skipped');
  assert.ok(store.db.users[x1].deleted && store.db.users[x2].deleted && !store.db.users[adm.user.id].deleted);
  step('the admin can delete the flagged accounts, and not their own');

  // signing in with a deleted name says why, and the name stays held for a day
  const json = { username: 'bc_x1', password: 'password123' };
  let lg = await post('/login', '', json);
  assert.strictEqual(lg.status, 403); assert.strictEqual(lg.body.code, 'botting_deleted'); assert.ok(/botting/.test(lg.body.error) && /deleted/.test(lg.body.error), lg.body.error);
  assert.strictEqual((await post('/login', '', { ...json, username: 'BC_X2' })).body.code, 'botting_deleted', 'any capitalisation');
  step('signing in with a deleted username says the accounts looked like botting and were deleted');
  const again = await post('/register', '', { username: 'bc_x1', password: 'password123', publicKey: 'k', encPrivKey: blob });
  assert.strictEqual(again.status, 409); step('the username cannot be registered during the hold');

  // after the day the names are free again
  for (const u of Object.values(store.db.users)) if (u.bottingHold) u.bottingHold.until = Date.now() - 1;
  lg = await post('/login', '', json);
  assert.strictEqual(lg.status, 401); assert.notStrictEqual(lg.body.code, 'botting_deleted');
  await signup(jar(), 'bc_x1'); step('after the hold the message is gone and the username can be used again');

  console.log('\nbotcheck-test: all passed');
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; }).finally(async () => { httpServer.close(); await cleanup(); process.exit(process.exitCode || 0); });
