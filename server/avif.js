'use strict';
// Turns an uploaded PNG, JPEG or WebP into the AVIF that a post keeps. The picture is turned upright, cut down to MAX_SIDE on its long side and
// saved without the camera's hidden data (location, device). One conversion runs at a time and a few may wait: on a small host a burst of
// uploads would otherwise eat all of the memory.
//
// Needs the `sharp` package. If it cannot load, convert() fails with code UNAVAILABLE and posts with pictures are refused (text posts still work).

const MAX_SIDE = Number(process.env.POST_IMAGE_MAX_SIDE) || 1440;
const QUALITY = Number(process.env.POST_IMAGE_QUALITY) || 50;
const MAX_PIXELS = 40_000_000; // a decoded picture is about 4 bytes a pixel: this keeps one upload under ~160 MB
const MAX_WAITING = 6;

let sharp = null;
function lib() {
  if (sharp) return sharp;
  try {
    sharp = require('sharp');
    sharp.cache(false);
    sharp.concurrency(1);
  } catch {
    throw Object.assign(new Error('Pictures cannot be converted on this server right now'), { code: 'UNAVAILABLE', status: 503 });
  }
  return sharp;
}

let running = false;
const waiting = [];
async function inLine(job) {
  if (running) {
    if (waiting.length >= MAX_WAITING) throw Object.assign(new Error('Lots of pictures are being processed. Try again in a moment'), { code: 'BUSY', status: 429 });
    await new Promise((resolve) => waiting.push(resolve));
  }
  running = true;
  try { return await job(); }
  finally { running = false; const next = waiting.shift(); if (next) next(); }
}

// -> { buf, width, height }. Throws an Error with code BAD_IMAGE (400), UNAVAILABLE (503) or BUSY (429).
async function convert(input, { maxSide = MAX_SIDE, quality = QUALITY } = {}) {
  const s = lib();
  return inLine(async () => {
    try {
      const { data, info } = await s(input, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
        .rotate()
        .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
        .avif({ quality, effort: 2 })
        .toBuffer({ resolveWithObject: true });
      return { buf: data, width: info.width, height: info.height };
    } catch (e) {
      throw Object.assign(new Error('That picture could not be read'), { code: 'BAD_IMAGE', status: 400, detail: e && e.message });
    }
  });
}

module.exports = { MAX_SIDE, convert };
