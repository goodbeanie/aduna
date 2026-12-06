// The app (client/src/nsfw.js) and the server (server/mediacheck.js) must reach the same verdict from the same odds: node server/nsfw-parity-test.js
// A picture a person's device lets through and the server then refuses (or the other way round) is the kind of bug this catches.
const assert = require('assert');
const mc = require('./mediacheck');

(async () => {
  const app = await import('../client/src/nsfw.js'); // client/package.json says "type": "module"; nsfw.js touches the page and the model only inside functions
  const sc = (explicit, sexy = 0) => ({ explicit, sexy });

  // the odds -> one look
  const odds = [
    [],
    [{ className: 'Porn', probability: 0.9 }],
    [{ className: 'Porn', probability: 0.2 }, { className: 'Hentai', probability: 0.15 }],
    [{ className: 'Hentai', probability: 0.95 }],
    [{ className: 'Sexy', probability: 0.7 }],
    [{ className: 'Sexy', probability: 0.8 }, { className: 'Neutral', probability: 0.2 }],
  ];
  for (const o of odds) assert.deepStrictEqual(app.scoreOf(o), mc.scoreOf(o), 'scoreOf ' + JSON.stringify(o));

  // every combination of a few levels, as one picture with and without closer looks, and as a video of several frames
  const levels = [0, 0.1, 0.29, 0.3, 0.44, 0.45, 0.5, 0.59, 0.6, 0.75, 0.96, 0.97, 1];
  const looks = [];
  for (const e of levels) for (const s of [0, 0.49, 0.5, 0.74, 0.75, 1]) looks.push(sc(e, s));
  let n = 0;
  for (const first of looks) {
    assert.strictEqual(app.needsSecondLook(first), mc.needsSecondLook(first), 'needsSecondLook ' + JSON.stringify(first));
    for (const extras of [[], [sc(0, 0)], [sc(0.3, 0.2)], [sc(0.4, 0.5)], [sc(0.6, 0.6), sc(0, 0)], [sc(0.05, 0.2), sc(0.05, 0.2), sc(0.05, 0.2), sc(0.05, 0.2), sc(0.05, 0.2)]]) {
      assert.strictEqual(app.decide([first], extras), mc.decide([first], extras), 'one picture ' + JSON.stringify([first, extras]));
      n++;
    }
  }
  for (const a of looks.filter((_, i) => i % 7 === 0)) for (const b of looks.filter((_, i) => i % 5 === 0)) for (const c of [sc(0), sc(0.7), sc(0, 0.9)]) {
    assert.strictEqual(app.decide([a, b, c]), mc.decide([a, b, c]), 'video ' + JSON.stringify([a, b, c]));
    n++;
  }
  console.log('✓ the app and the server agree on ' + n + ' cases');
  console.log('ALL PASSED');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
