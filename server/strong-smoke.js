// Checks that the STRONG model really loads and runs on this machine: node server/strong-smoke.js   (npm run check:strong)
// It downloads the model the first time (about 350 MB for fp32, into data/models, or MEDIA_STRONG_CACHE), so it needs internet once.
// It is not part of npm test: tests must not need the network. It prints the model's odds for a plain grey picture (should be near 0) and how long
// the first (loading) and second (warm) runs take, so you can see what an upload costs.
const zlib = require('zlib');
const mc = require('./mediacheck');

function crc32(buf) { let crc = 0xffffffff; for (const byte of buf) { crc ^= byte; for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
function grey(w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, 0x7f))), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const cfg = mc.settings({ ...process.env, MEDIA_CHECK: 'on', MEDIA_STRONG: 'on' });
  console.log('model:', cfg.strongModel, '| dtype:', cfg.strongDtype, '| cache:', cfg.strongCache);
  const png = grey(256, 256);
  for (const label of ['first run (loads the model)', 'second run']) {
    const t = Date.now();
    const odds = await mc.strongStillOdds(png, cfg);
    console.log(label + ':', 'odds of NSFW =', odds.toFixed(4), '(' + (Date.now() - t) + ' ms)');
    if (!(odds >= 0 && odds <= 1)) throw new Error('the odds must be a number between 0 and 1');
  }
  console.log('OK: the strong model runs. A plain grey picture should be close to 0.');
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e && (e.detail || e.message)); process.exit(1); });
