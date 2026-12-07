'use strict';
// Videos in posts. The person picks a video (up to 30 seconds) and it is shrunk with ffmpeg before it is stored: H.264 at 540p or less, a low
// quality setting with a bitrate ceiling, mono audio at a low bitrate, no metadata. A 30 second clip ends up around 1.5 to 2.5 MB (at most about 2.8 MB).
// The compressed copy is what gets checked for nudity and what everybody watches. The original is never kept.
//
// 540p means the video fits inside 960x540 (540x960 when it is upright). A smaller video is not made bigger.
// ffmpeg is found like everywhere else: FFMPEG_PATH, the ffmpeg-static package, or ffmpeg on the PATH.
// POST_VIDEO_PRESET (default veryfast) is the x264 preset. A slower one (medium, slow) gives smaller files and takes longer.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIMITS = {
  maxInput: 64 * 1024 * 1024, // what the person sends
  maxSeconds: 30,
  slack: 0.6,                 // a "30 second" clip is often 30.03 seconds long
  maxSide: 7680,
  maxOutput: 8 * 1024 * 1024, // far above what the settings below make, only a safety net
  long: 960,
  short: 540,
  fps: 30,
  crf: 34,                    // higher is smaller and blurrier
  maxrate: '700k',            // keeps busy scenes from growing
  bufsize: '1400k',
  audio: '48k',
  probeMs: 20_000,
  encodeMs: 150_000,
  concurrent: 1,              // x264 takes every core it can get
  maxWaiting: 4,
};

const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower'];
const preset = () => (PRESETS.includes(process.env.POST_VIDEO_PRESET) ? process.env.POST_VIDEO_PRESET : 'veryfast');

function binary() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const p = require('ffmpeg-static'); if (p) return p; } catch { /* the package is optional */ }
  return 'ffmpeg';
}

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

let running = 0;
const waiting = [];
function slot() {
  if (running < LIMITS.concurrent) { running++; return Promise.resolve(); }
  if (waiting.length >= LIMITS.maxWaiting) return Promise.reject(fail('Too many videos are being processed right now, try again in a moment', 503));
  return new Promise((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running--;
}

// -> { failed, stderr }. Rejects when ffmpeg is missing or was stopped for taking too long.
function exec(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(binary(), args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err && (err.code === 'ENOENT' || typeof err.code === 'string')) return reject(fail('Videos are not available on this server (ffmpeg is not installed)', 503));
      if (err && err.killed) return reject(fail('That video took too long to process. Try a shorter one'));
      resolve({ failed: !!err, stderr: String(stderr || '') });
    });
  });
}

// What `ffmpeg -i file` prints about a file -> { video, duration, width, height, fps }. duration is 0 when the file does not say.
function parseInfo(text) {
  const t = String(text || '');
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(t);
  const line = /Stream #\d+:\d+[^\n]*Video:(?![^\n]*attached pic)[^\n]*/.exec(t);
  const size = line && /[ ,](\d{2,5})x(\d{2,5})(?=[ ,[])/.exec(line[0]);
  const fps = line && /(\d+(?:\.\d+)?) fps/.exec(line[0]);
  return {
    video: !!line,
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    width: size ? Number(size[1]) : 0,
    height: size ? Number(size[2]) : 0,
    fps: fps ? Number(fps[1]) : 0,
  };
}

// Frame rate down to 30 when it is higher, then fit inside 960x540 (540x960 for an upright video) without growing or stretching.
// Both sides stay even, which H.264 needs. ffmpeg turns phone videos upright before the filters, so iw and ih are what people see.
function videoFilter(info) {
  const box = `w='min(iw,if(gte(iw,ih),${LIMITS.long},${LIMITS.short}))':h='min(ih,if(gte(iw,ih),${LIMITS.short},${LIMITS.long}))'`;
  const scale = `scale=${box}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  return info && info.fps > LIMITS.fps + 0.5 ? `fps=${LIMITS.fps},${scale}` : scale;
}

function encodeArgs(input, output, info) {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input,
    '-t', String(LIMITS.maxSeconds + 1), // a file that does not say how long it is gets cut here and is refused afterwards
    '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-sn', '-dn',
    '-vf', videoFilter(info),
    '-c:v', 'libx264', '-preset', preset(), '-profile:v', 'high', '-crf', String(LIMITS.crf), '-maxrate', LIMITS.maxrate, '-bufsize', LIMITS.bufsize, '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', LIMITS.audio, '-ac', '1', '-ar', '44100',
    '-movflags', '+faststart',
    output,
  ];
}

const tooLong = () => fail(`Videos can be ${LIMITS.maxSeconds} seconds at most`);

// buf: the video the person picked, in any format ffmpeg reads. Returns { buf, width, height, duration } with an MP4 that is at most 540p and
// LIMITS.maxSeconds long. Throws an Error with a message for the person; `status` on it is the HTTP status to answer with (400 unless noted).
async function makePostVideo(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw fail('Choose a video');
  if (buf.length > LIMITS.maxInput) throw fail(`That video is too big (max ${LIMITS.maxInput / 1024 / 1024} MB)`);
  await slot();
  let dir = null;
  try {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'aduna-vid-'));
    const input = path.join(dir, 'in.bin'); // no extension: ffmpeg works the format out from the bytes
    await fs.promises.writeFile(input, buf);
    const src = parseInfo((await exec(['-hide_banner', '-i', input], LIMITS.probeMs)).stderr);
    if (!src.video || !src.width) throw fail('That file is not a video ffmpeg can read');
    if (src.width > LIMITS.maxSide || src.height > LIMITS.maxSide) throw fail('That video is too large');
    if (src.duration > LIMITS.maxSeconds + LIMITS.slack) throw tooLong();

    const output = path.join(dir, 'out.mp4');
    const run = await exec(encodeArgs(input, output, src), LIMITS.encodeMs);
    if (/Unknown encoder|Encoder .* not found/i.test(run.stderr)) throw fail('Videos are not available on this server (its ffmpeg cannot write H.264)', 503);
    let out = null;
    try { out = await fs.promises.readFile(output); } catch { /* nothing was written */ }
    if (run.failed || !out || !out.length) throw fail('That video could not be processed. Try an mp4 or mov file');
    if (out.length > LIMITS.maxOutput) throw fail('That video is too heavy to post. Try a shorter one');

    const done = parseInfo((await exec(['-hide_banner', '-i', output], LIMITS.probeMs)).stderr);
    if (!done.video || !done.width) throw fail('That video could not be processed. Try an mp4 or mov file');
    if (done.duration > LIMITS.maxSeconds + LIMITS.slack) throw tooLong();
    return { buf: out, width: done.width, height: done.height, duration: Math.round(done.duration * 10) / 10 };
  } finally {
    release();
    if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// An MP4 has a box named ftyp at byte 4. AVIF and HEIC pictures are built the same way and have it too, so their brands (bytes 8 to 12) are turned away: the
// video route only serves videos.
const PICTURE_BRANDS = ['avif', 'avis', 'heic', 'heix', 'hevc', 'mif1', 'msf1'];
const isMp4 = (b) => Buffer.isBuffer(b) && b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && !PICTURE_BRANDS.includes(b.toString('latin1', 8, 12));

module.exports = { LIMITS, parseInfo, videoFilter, encodeArgs, makePostVideo, isMp4 };
