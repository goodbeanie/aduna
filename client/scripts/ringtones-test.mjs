// Seasonal ringtone choice: node client/scripts/ringtones-test.mjs   (try it in other time zones too: TZ=Pacific/Auckland node ...)
import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ringtoneFor, windowOf, DEFAULT_RINGTONE, SEASONAL } from '../src/ringtones.js';
const ok = (m) => console.log('✓', m);
const id = (y, m, d, h = 12, mi = 0) => ringtoneFor(new Date(y, m - 1, d, h, mi)).id; // local calendar date, any time of day

// Halloween: 1 Oct - 31 Oct, both ends included
assert.strictEqual(id(2026, 9, 30), 'default');
assert.strictEqual(id(2026, 10, 1), 'halloween');
assert.strictEqual(id(2026, 10, 22), 'halloween');
assert.strictEqual(id(2026, 10, 31), 'halloween');
assert.strictEqual(id(2026, 11, 1), 'default');
ok('Halloween: 1 Oct through 31 Oct, nothing outside');

// Christmas: 1 Dec - 31 Dec
assert.strictEqual(id(2026, 11, 30), 'default');
assert.strictEqual(id(2026, 12, 1), 'christmas');
assert.strictEqual(id(2026, 12, 25), 'christmas');
assert.strictEqual(id(2026, 12, 31), 'christmas');
assert.strictEqual(id(2027, 1, 1), 'default');
ok('Christmas: 1 Dec through 31 Dec, nothing outside');

// the rest of the year is the normal ringtone
for (const [y, m, d] of [[2026, 1, 1], [2026, 2, 14], [2026, 3, 29], [2026, 6, 21], [2026, 9, 30], [2026, 11, 20]]) assert.strictEqual(id(y, m, d), 'default', `${y}-${m}-${d}`);
ok('ordinary days use the default ringtone');

// a whole-year sweep: every day maps to exactly the window it should, in leap and non-leap years
for (const y of [2024, 2025, 2026, 2028]) {
  let halloween = 0, christmas = 0, def = 0;
  for (let t = new Date(y, 0, 1); t.getFullYear() === y; t = new Date(y, t.getMonth(), t.getDate() + 1)) {
    const r = ringtoneFor(t).id;
    if (r === 'halloween') halloween++; else if (r === 'christmas') christmas++; else def++;
  }
  assert.strictEqual(halloween, 31, `${y} halloween days`);
  assert.strictEqual(christmas, 31, `${y} christmas days`);
  assert.strictEqual(halloween + christmas + def, (y % 4 === 0) ? 366 : 365);
}
ok('a full-year sweep (leap years too) gives 31 days for each ringtone');

// time of day does not matter: the first and last minute of a window day
assert.strictEqual(ringtoneFor(new Date(2026, 9, 1, 0, 0, 0)).id, 'halloween', '1 Oct 00:00');
assert.strictEqual(ringtoneFor(new Date(2026, 8, 30, 23, 59, 59)).id, 'default', '30 Sep 23:59:59');
assert.strictEqual(ringtoneFor(new Date(2026, 9, 31, 23, 59, 59)).id, 'halloween', '31 Oct 23:59:59');
assert.strictEqual(ringtoneFor(new Date(2026, 10, 1, 0, 0, 0)).id, 'default', '1 Nov 00:00');
assert.strictEqual(ringtoneFor(new Date(2026, 11, 1, 0, 0, 0)).id, 'christmas', '1 Dec 00:00');
assert.strictEqual(ringtoneFor(new Date(2026, 11, 31, 23, 59, 59)).id, 'christmas', '31 Dec 23:59:59');
assert.strictEqual(ringtoneFor(new Date(2027, 0, 1, 0, 0, 0)).id, 'default', '1 Jan 00:00');
ok('it flips at local midnight');

// daylight saving: the changeover days must not shift the window by a day (US/EU clocks change around these dates)
assert.strictEqual(id(2026, 10, 25, 1, 30), 'halloween');
assert.strictEqual(id(2026, 10, 31, 23, 30), 'halloween');
assert.strictEqual(id(2026, 11, 1, 0, 30), 'default');
ok('daylight-saving changeover days are not off by one');

// bad input never throws and falls back to the normal ringtone
for (const bad of [new Date('nope'), undefined, null, 5, 'x']) assert.doesNotThrow(() => ringtoneFor(bad));
assert.strictEqual(ringtoneFor(new Date('nope')), DEFAULT_RINGTONE);
assert.strictEqual(ringtoneFor(null), DEFAULT_RINGTONE);
ok('an invalid date falls back to the default');

// windowOf reports the same edges the picker uses
{
  const h = SEASONAL.find((s) => s.id === 'halloween'), c = SEASONAL.find((s) => s.id === 'christmas');
  const hw = windowOf(h, 2026), cw = windowOf(c, 2026);
  assert.deepStrictEqual([hw.from.getMonth() + 1, hw.from.getDate(), hw.to.getMonth() + 1, hw.to.getDate()], [10, 1, 10, 31]);
  assert.deepStrictEqual([cw.from.getMonth() + 1, cw.from.getDate(), cw.to.getFullYear(), cw.to.getMonth() + 1, cw.to.getDate()], [12, 1, 2026, 12, 31]);
  for (const w of [hw, cw]) { assert.strictEqual(ringtoneFor(w.from).id === 'default', false); assert.strictEqual(ringtoneFor(w.to).id === 'default', false); }
}
ok('windowOf matches the picker');

// every ringtone points at a real file that is shipped with the app
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
for (const r of [DEFAULT_RINGTONE, ...SEASONAL]) {
  assert.ok(r.url.startsWith('/sounds/'), r.url);
  const f = path.join(pub, r.url);
  assert.ok(fs.existsSync(f) && fs.statSync(f).size > 10000, 'missing or empty: ' + f);
  assert.strictEqual(fs.readFileSync(f).subarray(0, 3).toString('latin1') === 'ID3' || fs.readFileSync(f)[0] === 0xff, true, 'not an mp3: ' + f);
}
ok('every ringtone file exists and is an mp3');

console.log('\nAll ringtone checks passed.');
