// Server-side nudity check for pictures, GIFs and videos. The browser runs the same model (nsfwjs, MobileNetV2, see client/src/nsfw.js) before
// it sends or shows a file, but a modified app, a bot or an old app version skips that. This runs on the server, where nobody can skip it.
//
// What it covers: every picture the server stores for everybody to see (profile pictures, banners, server icons, emoji, stickers, badges, bot
// pictures, artist pieces: see putImage in db.js) and every attachment in a server channel (those are not encrypted). It cannot look inside a
// DM or group attachment: those are encrypted in the browser, so the server only holds ciphertext. The two apps check those on the device.
//
// How: ffmpeg decodes the file (any picture or video format, so a renamed file is judged by what it really is) into 224x224 frames, and the model
// scores each one. A flagged still picture gets a second opinion (the middle square and the four quarters, closer up) before it is refused or blurred;
// a video or GIF is only blocked when two frames are explicit, or one is certain (see decide below). Frames are taken about once a second (at most MEDIA_CHECK_FRAMES, default 16, spread over the
// whole length), and after MEDIA_CHECK_BUDGET_S (default 20) the frames already looked at decide, so a long GIF or video cannot run past the
// proxy's time limit. If the model or ffmpeg cannot run, the answer is "unavailable": a PUBLIC picture is then REFUSED (set MEDIA_CHECK_FAIL=open
// to let those through too), but a channel ATTACHMENT is saved unchecked (set MEDIA_CHECK_FAIL=closed to refuse those as well). The sender's app and
// the readers' apps still check it on their devices, and the server logs every time this happens ("media check could not run").
//
// The STRONG MODEL (server only, optional): when the small model flags a picture or a frame as explicit, a bigger and more accurate model (a vision
// transformer, see STRONG_* below) gives its odds, and those replace the small model's explicit odds. If it is not installed or cannot run, the small
// model decides as before. Every public picture (profile pictures, banners, server icons and banners, posts, shop items) goes through putImage or the
// post routes, which call guardPublic, so they all get it.
//
// Switches: MEDIA_CHECK=on|off (default on; off when NODE_ENV=test unless a test says on), MEDIA_CHECK_FAIL=closed|open, MEDIA_CHECK_FRAMES,
// MEDIA_CHECK_TIMEOUT_S, MEDIA_CHECK_BUDGET_S, FFMPEG_PATH, MEDIA_STRONG=on|off, MEDIA_STRONG_MODEL, MEDIA_STRONG_DTYPE, MEDIA_STRONG_CACHE.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SIDE = 224;
const FRAME_BYTES = SIDE * SIDE * 3;
// same numbers and same rules as client/src/nsfw.js (server/nsfw-parity-test.js checks that the two give the same answers)
//
// The model gives five odds per look (Porn, Hentai, Sexy, Drawing, Neutral). One look at one squashed 224x224 copy of a picture is not very sure of
// itself: swimwear, gym photos, skin tones and anime art all get flagged now and then. So a flagged picture gets a SECOND OPINION (the middle square
// plus the four quarters, each closer up), a flagged video or GIF needs more than one bad frame, and only a look that is nearly certain decides alone.
const BLOCK_AT = 0.6;           // explicit odds this high on the whole picture: block, once a closer look agrees
const SURE_AT = 0.97;           // so high that nothing needs to agree
const CONFIRM_AT = 0.4;         // a closer look this explicit agrees with a first look of BLOCK_AT
const BLUR_EXPLICIT_AT = 0.3;   // not sure enough to block: blur
const BLUR_SEXY_AT = 0.75;      // "Sexy" alone (it was 0.6: swimwear, beach and gym photos went over it) ...
const SEXY_CONFIRM_AT = 0.5;    // ... and a closer look has to find it too
const HENTAI_WEIGHT = 0.75;     // drawn content counts less than a photo: cartoons and anime are the most common false alarm

// The STRONG MODEL (server only, optional): a much bigger and more accurate vision transformer (default AdamCodd/vit-base-nsfw-detector, run through
// @huggingface/transformers). It only gives one number, the odds that a picture is NSFW (no "suggestive" class), so it settles the EXPLICIT question only:
// whenever the small model flags a picture or a video frame as explicit, the strong one is asked, and its answer replaces the small model's explicit
// odds. The small model still does everything else (the first look at every file, and "Sexy" on its own). If the strong model is not installed or cannot
// run, nothing changes: the small model and its closer looks decide, exactly as before (a flagged picture is never let through because of that).
const STRONG_SIDE = 384;           // the strong model's input size
const STRONG_CLEAR_BELOW = 0.15;   // the strong model is this sure a picture is fine: it is cleared, whatever the small model thought (unless it was certain)
const STRONG_MAX_FRAMES = 6;       // at most this many flagged video or GIF frames are put to the strong model

const EXPLICIT_MSG = "That image looks like nudity or explicit content, so it can't be used here";
const SUGGESTIVE_MSG = 'That image looks too suggestive for a picture everyone can see. Try a different one';
const UNAVAILABLE_MSG = "The picture check isn't available right now, so the file wasn't saved. Try again in a minute";
const BUSY_MSG = 'Lots of pictures are being checked right now. Try again in a moment';
const ANIMATED_WEBP_MSG = "Animated WebP files can't be checked yet. Send it as a GIF or a video instead";

function settings(env = process.env) {
  const test = env.NODE_ENV === 'test';
  const mode = String(env.MEDIA_CHECK || '').trim().toLowerCase();
  const fail = String(env.MEDIA_CHECK_FAIL || '').trim().toLowerCase();
  const strongMode = String(env.MEDIA_STRONG || '').trim().toLowerCase();
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
  return {
    on: mode ? !['off', '0', 'false', 'no'].includes(mode) : !test,
    // failOpen: for public pictures (profile, banner, icon...), only when MEDIA_CHECK_FAIL=open.
    // chatFailOpen: for channel attachments, on by default (MEDIA_CHECK_FAIL=closed turns it off): when the check itself cannot run (no ffmpeg, the model
    // will not load, too slow) the file is still saved, because refusing it made every upload fail. A file the check ran on and found explicit is always refused.
    failOpen: fail === 'open',
    chatFailOpen: fail !== 'closed',
    frames: Math.round(num(env.MEDIA_CHECK_FRAMES, 16, 3, 120)),
    timeoutMs: num(env.MEDIA_CHECK_TIMEOUT_S, 45, 5, 300) * 1000,
    budgetMs: num(env.MEDIA_CHECK_BUDGET_S, 20, 3, 120) * 1000, // after this long on the model, the frames already looked at decide
    maxQueue: 12, // checks waiting for their turn (the model runs one at a time); more than this and the upload is told to try again
    idleMs: 15 * 60_000, // the model is let go after this long without a check, so an idle server does not keep it in memory
    ffmpeg: String(env.FFMPEG_PATH || '').trim(),
    // the strong model: MEDIA_STRONG=on|off (default on, off when NODE_ENV=test), MEDIA_STRONG_MODEL (a Hugging Face model id with ONNX weights),
    // MEDIA_STRONG_DTYPE (fp32 by default; q8 is smaller and faster but slightly less accurate), MEDIA_STRONG_CACHE (where the model is kept on disk)
    strong: strongMode ? !['off', '0', 'false', 'no'].includes(strongMode) : !test,
    strongModel: String(env.MEDIA_STRONG_MODEL || '').trim() || 'AdamCodd/vit-base-nsfw-detector',
    strongDtype: String(env.MEDIA_STRONG_DTYPE || '').trim() || 'fp32',
    strongCache: String(env.MEDIA_STRONG_CACHE || '').trim() || path.join(__dirname, '..', 'data', 'models'),
  };
}

// ---------- what a file really is (magic bytes, never the name or the claimed type) ----------
// -> { kind: 'image' | 'video' | 'audio' | 'other' | 'unknown', mime }. 'unknown' means the first bytes say nothing: the caller may ask ffmpeg.
function sniff(b) {
  if (!Buffer.isBuffer(b) || b.length < 4) return { kind: 'unknown', mime: '' };
  const s = (from, to) => b.toString('latin1', from, to);
  if (b[0] === 0x89 && s(1, 4) === 'PNG') return { kind: 'image', mime: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (s(0, 6) === 'GIF87a' || s(0, 6) === 'GIF89a') return { kind: 'image', mime: 'image/gif' };
  if (s(0, 4) === 'RIFF' && b.length > 12) {
    if (s(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp', animated: s(12, 16) === 'VP8X' && b.length > 20 && (b[20] & 2) === 2 };
    if (s(8, 11) === 'AVI') return { kind: 'video', mime: 'video/x-msvideo' };
    if (s(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav' };
  }
  if (s(0, 2) === 'BM' && b.length > 30 && b.readUInt32LE(6) === 0) return { kind: 'image', mime: 'image/bmp' }; // the reserved header bytes are zero: text that starts with BM is not
  if ((s(0, 4) === 'II*\0' || s(0, 4) === 'MM\0*')) return { kind: 'image', mime: 'image/tiff' };
  if (b.length > 12 && s(4, 8) === 'ftyp') {
    const brand = s(8, 12);
    if (/^(avif|avis)$/.test(brand)) return { kind: 'image', mime: 'image/avif' };
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return { kind: 'image', mime: 'image/heic' };
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'F4A ') return { kind: 'audio', mime: 'audio/mp4' };
    return { kind: 'video', mime: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4' }; // mp4, mov, m4v, 3gp...
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'video', mime: 'video/webm' }; // webm / mkv
  if (s(0, 4) === 'OggS') return { kind: 'video', mime: 'video/ogg' }; // ogg may be audio or video: ffmpeg decides
  if (s(0, 3) === 'FLV' && b[3] === 1) return { kind: 'video', mime: 'video/x-flv' };
  if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75) return { kind: 'video', mime: 'video/x-ms-wmv' };
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && (b[3] === 0xba || b[3] === 0xb3)) return { kind: 'video', mime: 'video/mpeg' };
  if (b[0] === 0x47 && b.length > 376 && b[188] === 0x47 && b[376] === 0x47) return { kind: 'video', mime: 'video/mp2t' };
  if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg' };
  if (s(0, 4) === 'fLaC') return { kind: 'audio', mime: 'audio/flac' };
  if (s(0, 2) === 'PK' || s(0, 4) === '%PDF' || s(0, 2) === 'MZ' || s(0, 4) === '\x7fELF' || (b[0] === 0x1f && b[1] === 0x8b) || s(0, 6) === '7z\xbc\xaf\x27\x1c' || s(0, 4) === 'Rar!') return { kind: 'other', mime: '' };
  if (!b.subarray(0, Math.min(b.length, 512)).includes(0)) return { kind: 'other', mime: '' }; // plain text and the like: no NUL byte near the start
  return { kind: 'unknown', mime: '' };
}

// ---------- running ffmpeg ----------
function binary(cfg) {
  if (cfg && cfg.ffmpeg) return cfg.ffmpeg;
  try { const p = require('ffmpeg-static'); if (p) return p; } catch { /* the package is optional */ }
  return 'ffmpeg';
}
function run(bin, args, { timeoutMs, binaryOut = false }) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: binaryOut ? 'buffer' : 'utf8' }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') return reject(Object.assign(new Error('ffmpeg is not installed'), { code: 'UNAVAILABLE' }));
      if (err && typeof err.code === 'string') return reject(Object.assign(new Error('ffmpeg could not be started (' + err.code + ')'), { code: 'UNAVAILABLE' })); // EACCES, ENOEXEC...: a binary that cannot run is the server's problem, not the file's
      if (err && err.killed) return reject(Object.assign(new Error('ffmpeg took too long'), { code: 'UNAVAILABLE' }));
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr: String(stderr || '') });
    });
  });
}
const seconds = (txt) => { const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(txt || ''); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0; };

// -> { streams: bool, video: bool, duration }. streams is false when ffmpeg could not open the file at all; video is true when there is a
// picture stream ("Stream ... Video:"). A cover-art picture inside an mp3 does not count.
async function probe(file, cfg) {
  const r = await run(binary(cfg), ['-hide_banner', '-i', file], { timeoutMs: cfg.timeoutMs }); // no output file: prints the streams, then exits with an error (expected)
  const streams = /Stream #\d+:\d+/.test(r.stderr);
  const video = /Stream #\d+:\d+[^\n]*Video:(?![^\n]*attached pic)/.test(r.stderr);
  return { streams, video, duration: seconds(r.stderr) };
}

// How many frames to take and how often. A still picture gets one. Up to MEDIA_CHECK_FRAMES, about one a second; a longer file gets that many
// spread evenly over its length.
function plan(duration, maxFrames) {
  if (!(duration > 0)) return { count: Math.min(maxFrames, 8), fps: 2 }; // length unknown (some GIFs): the first few seconds at two a second
  const count = Math.max(2, Math.min(maxFrames, Math.ceil(duration)));
  return { count, fps: count / duration };
}

// -> Buffer holding n raw RGB frames (n * 224 * 224 * 3 bytes). Throws UNAVAILABLE when the file cannot be decoded.
const SCALE = `scale=${SIDE}:${SIDE}:flags=bilinear,format=rgb24`;
const grab = (input, vf, count, cfg) => run(binary(cfg), ['-hide_banner', '-v', 'error', '-nostdin', '-i', input, '-an', '-sn', '-vf', vf, '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { timeoutMs: cfg.timeoutMs, binaryOut: true });

async function frames(buf, cfg, forceStill = false) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aduna-media-'));
  try {
    const input = path.join(dir, 'in.bin'); // no extension: ffmpeg works the format out from the bytes
    await fs.promises.writeFile(input, buf);
    let pl = { count: 1, fps: 1 };
    if (!forceStill) {
      const p = await probe(input, cfg);
      if (!p.streams) throw Object.assign(new Error('could not open that file'), { code: 'UNREADABLE' });
      if (!p.video) throw Object.assign(new Error('no picture in that file'), { code: 'NOT_MEDIA' }); // audio only (webm, ogg, mp4 with sound)
      pl = plan(p.duration, cfg.frames);
    }
    // the first picture always (a one-frame WebP or a GIF of unknown length gives nothing through the fps filter), then the sampled ones
    const first = await grab(input, SCALE, 1, cfg);
    let out = first.stdout;
    if (!Buffer.isBuffer(out) || out.length < FRAME_BYTES) throw Object.assign(new Error('could not read that file: ' + String(first.stderr).trim().split(/\r?\n/).slice(-1)[0]), { code: 'UNREADABLE' });
    if (pl.count > 1) {
      const more = await grab(input, `fps=${pl.fps.toFixed(5)},${SCALE}`, pl.count, cfg).catch(() => null);
      if (more && Buffer.isBuffer(more.stdout) && more.stdout.length >= FRAME_BYTES) out = Buffer.concat([out.subarray(0, FRAME_BYTES), more.stdout]);
    }
    return out.subarray(0, Math.floor(out.length / FRAME_BYTES) * FRAME_BYTES);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// The second opinion for a still picture: the middle square (not squashed, so shapes keep their proportions) and the four quarters (each one gets the
// model's full 224x224 for a part of the picture, so small things are seen bigger). Only asked for when the first look flagged the picture.
// -> Buffer of up to 5 raw frames; a view ffmpeg cannot cut (a picture too small to quarter) is left out.
const VIEWS = [
  "crop=w='min(iw,ih)':h='min(iw,ih)'",
  'crop=iw/2:ih/2:0:0',
  'crop=iw/2:ih/2:iw/2:0',
  'crop=iw/2:ih/2:0:ih/2',
  'crop=iw/2:ih/2:iw/2:ih/2',
];
async function moreViews(buf, cfg) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aduna-media-'));
  try {
    const input = path.join(dir, 'in.bin');
    await fs.promises.writeFile(input, buf);
    const got = [];
    for (const crop of VIEWS) {
      const r = await grab(input, `${crop},${SCALE}`, 1, cfg).catch(() => null);
      if (r && Buffer.isBuffer(r.stdout) && r.stdout.length >= FRAME_BYTES) got.push(r.stdout.subarray(0, FRAME_BYTES));
    }
    return Buffer.concat(got);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- the model ----------
let tf = null, model = null, loading = null, idleTimer = null;
function getModel() {
  if (model) return Promise.resolve(model);
  if (!loading) {
    loading = (async () => {
      try {
        tf = require('@tensorflow/tfjs'); // pure JavaScript (slow but needs nothing native). @tensorflow/tfjs-node is used instead if it is installed.
        try { tf = require('@tensorflow/tfjs-node'); } catch { /* not installed: the plain one is fine */ }
        await tf.setBackend(tf.getBackend() === 'tensorflow' ? 'tensorflow' : 'cpu');
        await tf.ready();
        const { load } = require('nsfwjs/core');
        const { MobileNetV2Model } = require('nsfwjs/models/mobilenet_v2');
        model = await load('MobileNetV2', { modelDefinitions: [MobileNetV2Model], size: SIDE });
        return model;
      } catch (e) {
        throw Object.assign(new Error('the picture model could not load: ' + (e && e.message)), { code: 'UNAVAILABLE' });
      }
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}
function touchIdle(cfg) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { try { model && model.model && model.model.dispose && model.model.dispose(); } catch { /* ignore */ } model = null; loading = null; releaseStrong(); }, cfg.idleMs);
  idleTimer.unref();
}

// One look -> { explicit, sexy }. Hentai (drawn) counts less than Porn (photographed): see HENTAI_WEIGHT.
function scoreOf(predictions) {
  const p = {};
  for (const x of predictions) p[x.className] = x.probability;
  return { explicit: (p.Porn || 0) + HENTAI_WEIGHT * (p.Hentai || 0), sexy: p.Sexy || 0 };
}
// the old answers as scores, so a classify function that returns 'ok' | 'blur' | 'block' (the tests do) still works
const LEGACY = { ok: { explicit: 0, sexy: 0 }, blur: { explicit: 0.4, sexy: 0 }, block: { explicit: 1, sexy: 0 } };
const asScore = (v) => (typeof v === 'string' ? LEGACY[v] || LEGACY.ok : v);

// Does the first look at a still picture need a second opinion? Only a flagged one does; everything else is settled by the first look.
const needsSecondLook = (s) => (s.explicit >= BLUR_EXPLICIT_AT && s.explicit < SURE_AT) || s.sexy >= BLUR_SEXY_AT;

// One picture: its first look, and the closer looks at it if there were any.
function decideOne(s, extras) {
  const seen = extras.length > 0;
  const peak = seen ? Math.max(...extras.map((e) => e.explicit)) : 0;
  const peakSexy = seen ? Math.max(...extras.map((e) => e.sexy)) : 0;
  if (s.explicit >= SURE_AT) return 'block';
  if (s.explicit >= BLOCK_AT) return !seen || peak >= CONFIRM_AT ? 'block' : 'blur'; // a closer look that finds nothing: not sure enough to refuse outright
  if (s.explicit >= BLUR_EXPLICIT_AT) {
    if (!seen) return 'blur';
    if (peak >= BLOCK_AT) return 'block'; // the closer look is clear where the first was not
    return peak >= BLUR_EXPLICIT_AT || s.explicit >= 0.45 ? 'blur' : 'ok';
  }
  if (s.sexy >= BLUR_SEXY_AT) return !seen || peakSexy >= SEXY_CONFIRM_AT || peak >= BLUR_EXPLICIT_AT ? 'blur' : 'ok';
  return 'ok';
}

// frames: the first look at each frame looked at (one for a picture, several for a video or GIF); extras: the closer looks at a still picture.
// A video or GIF is only blocked when two frames are explicit (one frame is often a blip: a cut, a skin-coloured close-up), unless one is certain.
function decide(frames, extras = []) {
  if (!frames.length) return 'ok';
  if (frames.length === 1) return decideOne(frames[0], extras);
  let strikes = 0, flagged = 0, sexy = 0;
  for (const s of frames) {
    if (s.explicit >= SURE_AT) return 'block';
    if (s.explicit >= BLOCK_AT) { strikes++; flagged++; } else if (s.explicit >= BLUR_EXPLICIT_AT) flagged++; else if (s.sexy >= BLUR_SEXY_AT) sexy++;
  }
  if (strikes >= 2) return 'block';
  if (strikes >= 1 || flagged >= 2 || sexy >= 2) return 'blur';
  return 'ok';
}

const verdictOf = (predictions) => decide([scoreOf(predictions)]);

// Looks at each frame in turn. Stops once the answer cannot change (a certain block, or two explicit frames) unless stopEarly is false.
async function classifyFrames(raw, classifyFn, budgetMs = Infinity, stopEarly = true) {
  const scores = [];
  const n = raw.length / FRAME_BYTES, started = Date.now();
  let strikes = 0;
  for (let i = 0; i < n; i++) {
    // the plain JS backend takes about a second a frame: a long GIF or video would run past the proxy's time limit and the upload would fail,
    // so after the budget the frames already looked at decide (the sampling is spread over the whole length, so they cover all of it)
    if (scores.length && Date.now() - started > budgetMs) break;
    const s = asScore(await classifyFn(raw.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES)));
    scores.push(s);
    if (stopEarly && n > 1 && (s.explicit >= SURE_AT || (stopEarly !== 'sure' && s.explicit >= BLOCK_AT && ++strikes >= 2))) break;
    await new Promise((resolve) => setImmediate(resolve)); // the plain JS backend holds the process for about a second a frame: let requests in between
  }
  return { verdict: decide(scores), frames: n, looked: scores.length, scores };
}
async function modelClassify(frame) {
  const net = await getModel();
  const x = tf.tensor3d(new Uint8Array(frame.buffer, frame.byteOffset, FRAME_BYTES), [SIDE, SIDE, 3], 'int32');
  try { return scoreOf(await net.classify(x, 5)); } finally { x.dispose(); }
}

// ---------- the strong model (optional, see STRONG_* above) ----------
let strongNet = null, strongLoading = null, strongFailedAt = 0, strongWarned = false;
function getStrong(cfg) {
  if (strongNet) return Promise.resolve(strongNet);
  if (Date.now() - strongFailedAt < 5 * 60_000) return Promise.reject(Object.assign(new Error('the strong picture model is not available (trying again in a few minutes)'), { code: 'UNAVAILABLE' }));
  if (!strongLoading) {
    strongLoading = (async () => {
      try {
        const hf = await import('@huggingface/transformers'); // an ES module, so it is imported rather than required; an optional dependency
        hf.env.cacheDir = cfg.strongCache;
        const pipe = await hf.pipeline('image-classification', cfg.strongModel, { dtype: cfg.strongDtype });
        strongNet = { pipe, RawImage: hf.RawImage };
        strongFailedAt = 0; strongWarned = false;
        return strongNet;
      } catch (e) {
        throw Object.assign(new Error('the strong picture model could not load: ' + (e && e.message)), { code: 'UNAVAILABLE' });
      }
    })().catch((e) => { strongLoading = null; strongFailedAt = Date.now(); throw e; });
  }
  return strongLoading;
}
function releaseStrong() {
  const net = strongNet;
  strongNet = null; strongLoading = null;
  try { net && net.pipe && net.pipe.dispose && Promise.resolve(net.pipe.dispose()).catch(() => {}); } catch { /* ignore */ }
}
// Logged once per outage, not once per picture.
function strongWarn(e) {
  if (strongWarned) return;
  strongWarned = true;
  console.warn('media check: the strong model could not run, the small model decides (' + (e && (e.detail || e.message)) + ')');
}

// One raw RGB picture (side x side) -> the odds (0..1) that it is NSFW.
async function strongOdds(rgb, side, cfg) {
  const { pipe, RawImage } = await getStrong(cfg);
  const img = new RawImage(new Uint8ClampedArray(rgb.subarray(0, side * side * 3)), side, side, 3);
  const out = await pipe(img, { top_k: 2 });
  const list = Array.isArray(out) ? out : [out];
  const bad = list.find((x) => /nsfw|explicit|porn/i.test(String(x.label)));
  if (bad) return Math.min(1, Math.max(0, Number(bad.score)));
  const good = list.find((x) => /sfw|normal|safe|neutral/i.test(String(x.label)));
  if (good) return Math.min(1, Math.max(0, 1 - Number(good.score)));
  throw Object.assign(new Error('the strong model gave labels this check does not know: ' + list.map((x) => x.label).join(', ')), { code: 'UNAVAILABLE' });
}
// a flagged video or GIF frame (already decoded at 224x224: the model scales it up, a little less sharp than a still picture)
const strongFrameOdds = (frame, cfg) => strongOdds(frame, SIDE, cfg);
// a flagged still picture: decoded again at the strong model's own size
async function strongStillOdds(buf, cfg) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aduna-media-'));
  try {
    const input = path.join(dir, 'in.bin');
    await fs.promises.writeFile(input, buf);
    const r = await grab(input, `scale=${STRONG_SIDE}:${STRONG_SIDE}:flags=bicubic,format=rgb24`, 1, cfg);
    const need = STRONG_SIDE * STRONG_SIDE * 3;
    if (!Buffer.isBuffer(r.stdout) || r.stdout.length < need) throw Object.assign(new Error('could not decode the picture for the strong model'), { code: 'UNAVAILABLE' });
    return await strongOdds(r.stdout, STRONG_SIDE, cfg);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// The strong model's odds replace the small model's explicit odds for a frame the small model flagged. A first look that was nearly certain (SURE_AT)
// is never overruled. One that said "block" and a strong model that is only a little doubtful gives a blur, not a pass: it is cleared only when the strong
// model is clearly sure (STRONG_CLEAR_BELOW). "Sexy" stays as the small model gave it.
function refineScore(first, odds) {
  if (first.explicit >= SURE_AT) return first;
  let explicit = odds;
  if (first.explicit >= BLOCK_AT && odds >= STRONG_CLEAR_BELOW) explicit = Math.max(odds, BLUR_EXPLICIT_AT);
  return { explicit, sexy: first.sexy, strong: odds, small: first.explicit };
}
const strongApplies = (s) => s.explicit >= BLUR_EXPLICIT_AT && s.explicit < SURE_AT;

// ---------- one check at a time ----------
let active = false;
const waiting = [];
async function inLine(job, cfg) {
  if (active) {
    if (waiting.length >= cfg.maxQueue) throw Object.assign(new Error(BUSY_MSG), { code: 'BUSY' });
    await new Promise((resolve) => waiting.push(resolve));
  }
  active = true;
  try { return await job(); }
  finally { active = false; const next = waiting.shift(); if (next) next(); }
}

// ---------- the check ----------
// check(buf) -> { verdict: 'ok' | 'blur' | 'block', frames, kind, mime } or { verdict: 'skipped' } (not a picture or video, or the check is switched off).
// Throws an Error with code UNAVAILABLE / BUSY when it could not be done: the caller decides (see guard()).
// deps lets the tests replace the pieces that need ffmpeg and the model.
async function check(buf, { cfg = settings(), deps = {} } = {}) {
  if (!cfg.on) return { verdict: 'skipped' };
  const d = { frames, classify: modelClassify, probe, moreViews, strongStill: strongStillOdds, strongFrame: strongFrameOdds, ...deps };
  const s = sniff(buf);
  if (s.kind === 'audio' || s.kind === 'other') return { verdict: 'skipped', kind: s.kind };
  const still = s.kind === 'image' && s.mime !== 'image/gif' && !s.animated; // a GIF or an animated WebP is decoded as video
  return inLine(async () => {
    let raw;
    try { raw = await d.frames(buf, cfg, still); }
    catch (e) {
      if (e.code === 'NOT_MEDIA') return { verdict: 'skipped', kind: 'other' }; // ffmpeg opened it and there is no picture in it
      if (e.code === 'UNREADABLE') {
        if (s.animated) throw Object.assign(new Error(ANIMATED_WEBP_MSG), { code: 'UNSUPPORTED', detail: e.message }); // ffmpeg's WebP decoder does not do animation
        if (s.kind === 'video' || s.kind === 'image') throw Object.assign(new Error(UNAVAILABLE_MSG), { code: 'UNAVAILABLE', unreadable: true, detail: e.message }); // looks like media but cannot be read: never let through, not even when the check itself is down (a crafted file a browser can show but ffmpeg cannot read would get around it)
        return { verdict: 'skipped', kind: 'other' };
      }
      throw e;
    }
    // with the strong model on, a video is not given up on after two flagged frames: it may clear them, and then the rest of the video still has to be looked at
    const got = await classifyFrames(raw, d.classify, cfg.budgetMs, cfg.strong ? 'sure' : true);
    const started = Date.now();
    // The strong model: every frame the small model flagged as explicit is put to it, and its answer replaces the small model's explicit odds.
    // If it cannot run, nothing changes here and the closer looks below decide as before.
    let strongRan = false;
    if (cfg.strong) {
      try {
        if (still) {
          if (got.scores.length === 1 && strongApplies(got.scores[0])) {
            const odds = await d.strongStill(buf, cfg);
            got.scores = [refineScore(got.scores[0], odds)];
            got.verdict = decide(got.scores);
            strongRan = true;
          }
        } else {
          let asked = 0;
          const next = got.scores.slice(); // only kept if every flagged frame could be put to the strong model: a half-refined list would mix two opinions
          for (let i = 0; i < next.length && asked < STRONG_MAX_FRAMES && Date.now() - started <= cfg.budgetMs; i++) {
            if (!strongApplies(next[i])) continue;
            const odds = await d.strongFrame(raw.subarray(i * FRAME_BYTES, (i + 1) * FRAME_BYTES), cfg);
            next[i] = refineScore(next[i], odds);
            asked++;
          }
          if (asked) { got.scores = next; got.verdict = decide(got.scores); strongRan = true; }
        }
        if (strongRan) got.strong = got.scores.filter((s) => typeof s.strong === 'number').map((s) => s.strong);
      } catch (e) { strongWarn(e); /* the small model decides: scores that were already refined stay refined, the rest are as the small model gave them */ }
    }
    // The second opinion: a flagged still picture is looked at again, closer up. If that cannot run, the first look decides (it never lets a picture through that it flagged).
    // When the strong model has already answered the explicit question, only "Sexy" on its own is left to look at closer up.
    const cur = got.scores[0];
    const wantsCloser = still && got.scores.length === 1 && (strongRan ? cur.explicit < BLUR_EXPLICIT_AT && cur.sexy >= BLUR_SEXY_AT : needsSecondLook(cur));
    if (wantsCloser) {
      try {
        const more = await d.moreViews(buf, cfg);
        const extra = await classifyFrames(more, d.classify, cfg.budgetMs, false);
        got.verdict = decide(got.scores, extra.scores);
        got.second = extra.scores.length;
      } catch (e) { console.warn('media check: the second look could not run, the first look decides:', e && e.message); }
    }
    touchIdle(cfg);
    return { ...got, kind: s.kind === 'unknown' ? 'video' : s.kind, mime: s.mime };
  }, cfg);
}

// Raised for the routes: err.code === 'MEDIA_REFUSED' becomes a 422 in index.js.
const refuse = (message, detail) => Object.assign(new Error(message), { code: 'MEDIA_REFUSED', status: 422, detail });

async function guard(buf, { strict, cfg = settings(), deps } = {}) {
  let r;
  try { r = await check(buf, { cfg, deps }); }
  catch (e) {
    // 'BUSY', an animated WebP (UNSUPPORTED: only the apps can look inside it) and a file that could not be read (e.unreadable) are never let through. Everything else means the check itself could not run.
    const open = e.code !== 'BUSY' && e.code !== 'UNSUPPORTED' && !e.unreadable && (strict ? cfg.failOpen : cfg.chatFailOpen);
    if (open) { console.warn('media check could not run, file saved unchecked (' + (strict ? 'MEDIA_CHECK_FAIL=open' : 'chat attachment; MEDIA_CHECK_FAIL=closed to refuse') + '):', e.detail || e.message); return { verdict: 'skipped' }; }
    console.error('media check failed:', e.detail || e.message);
    throw refuse(e.code === 'BUSY' ? BUSY_MSG : e.code === 'UNSUPPORTED' ? e.message : UNAVAILABLE_MSG, e.message);
  }
  if (r.verdict === 'block') throw refuse(EXPLICIT_MSG);
  if (r.verdict === 'blur' && strict) throw refuse(SUGGESTIVE_MSG);
  return r;
}
// Public pictures (anything everybody can see: it cannot be blurred, so 'blur' is refused too). Resolves with the check's answer, or throws MEDIA_REFUSED.
const guardPublic = (buf, opts = {}) => guard(buf, { ...opts, strict: true });
// Chat attachments: nudity is refused, a suggestive file is let through (the reader's app blurs it).
const guardChat = (buf, opts = {}) => guard(buf, { ...opts, strict: false });

// The type an attachment is stored and shown with, from what the bytes are and what the sender said. A picture is always called a picture,
// and nothing that is not a picture is called one. Audio and video may swap (webm and ogg hold either), so the sender's word stands there.
function settleType(claimed, real) {
  const c = String(claimed || '');
  if (real.kind === 'image') return real.mime;
  if (/^image\//.test(c)) return 'application/octet-stream';
  if (/^video\//.test(c)) return real.kind === 'video' ? c : real.kind === 'audio' ? real.mime : 'application/octet-stream';
  if (/^audio\//.test(c)) return real.kind === 'audio' || real.kind === 'video' ? c : 'application/octet-stream';
  return c;
}

module.exports = { settings, sniff, plan, settleType, scoreOf, decide, needsSecondLook, verdictOf, classifyFrames, moreViews, refineScore, strongApplies, strongStillOdds, check, guard, guardPublic, guardChat, refuse, EXPLICIT_MSG, SUGGESTIVE_MSG, UNAVAILABLE_MSG, BUSY_MSG, FRAME_BYTES };
