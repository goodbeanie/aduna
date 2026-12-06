// Runs the real picture check on every picture in a folder, so thresholds can be tuned on real examples:
//   npm run check:folder -- path/to/folder        (or: node server/media-folder-check.js path/to/folder)
// For each file it prints the final verdict (what an upload would get), the small model's first look (explicit / sexy), and the strong model's
// odds of NSFW, so you can see where the two disagree. Put the pictures that were wrongly blocked in one folder, and a few that were rightly
// blocked in another, and run it on both. Nothing is saved or changed. Needs internet once to download the strong model (see strong-smoke.js).
const fs = require('fs');
const path = require('path');
const mc = require('./mediacheck');

(async () => {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { console.error('Usage: node server/media-folder-check.js <folder with pictures>'); process.exit(2); }
  const cfg = mc.settings({ ...process.env, MEDIA_CHECK: 'on', MEDIA_STRONG: 'on' });
  const files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort();
  const pad = (s, n) => String(s).padEnd(n).slice(0, n);
  console.log(pad('file', 34), pad('verdict', 8), pad('small explicit', 15), pad('small sexy', 11), 'strong NSFW odds');
  const tally = {};
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    let verdict = '?', first = null, strong = '-';
    try {
      const r = await mc.check(buf, { cfg });
      verdict = r.verdict;
      first = r.scores && r.scores[0];
      if (mc.sniff(buf).kind === 'image') strong = (await mc.strongStillOdds(buf, cfg)).toFixed(3);
    } catch (e) { verdict = 'error: ' + (e.detail || e.message); }
    tally[verdict] = (tally[verdict] || 0) + 1;
    console.log(pad(f, 34), pad(verdict, 8), pad(first ? (first.small ?? first.explicit).toFixed(3) : '-', 15), pad(first ? first.sexy.toFixed(3) : '-', 11), strong);
  }
  console.log('\nTotals:', JSON.stringify(tally));
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e && (e.detail || e.message)); process.exit(1); });
