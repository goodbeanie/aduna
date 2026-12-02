import { useEffect, useState } from 'react';
import { imageUrl } from './image.js';

// The "main colour" of a post, for the glow around it in the reels feed on a wide screen (reels.css: .rl-glow).
//  - a post with a picture: the most common colour of its first picture, favouring vivid ones over greys, found by shrinking it to a 24 x 24 sample
//    and counting the pixels in 24 hue buckets. The pictures come from this same site (/api/images/...), so the canvas may read them.
//  - a post without one: the hue of its plain background, which already comes from the post's id (PostCard.jsx hueOf).
// The answer is { h, s, l } for CSS (hsl(var(--gh) var(--gs) var(--gl))), already lifted to a glowing level: never dark, never washed out.

const SIZE = 24;
const BUCKETS = 24;
const STEP = 360 / BUCKETS;
const cache = new Map(); // picture id -> colour, or null when it could not be read (so it is not tried again)

const glowOf = (h, s) => ({ h: Math.round(((h % 360) + 360) % 360), s: Math.round(Math.max(48, Math.min(88, s))), l: 56 });

function dominant(img) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, SIZE, SIZE);
  const px = g.getImageData(0, 0, SIZE, SIZE).data;
  const weight = new Array(BUCKETS).fill(0);
  const sat = new Array(BUCKETS).fill(0);
  let grey = 0, light = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const max = Math.max(r, gg, b), min = Math.min(r, gg, b), d = max - min;
    const l = (max + min) / 2;
    n++; light += l;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (s < 0.15 || l < 0.08 || l > 0.95) { grey++; continue; } // black, white and grey say nothing about the colour
    let h = max === r ? ((gg - b) / d) % 6 : max === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
    h = (h * 60 + 360) % 360;
    const k = Math.floor(h / STEP) % BUCKETS;
    const w = s * (1 - Math.abs(2 * l - 1) * 0.6); // vivid, and not too dark or too light, counts for more
    weight[k] += w; sat[k] += s * w;
  }
  if (!n) return null;
  let best = 0;
  for (let k = 1; k < BUCKETS; k++) if (weight[k] > weight[best]) best = k;
  if (weight[best] <= 0 || grey > n * 0.9) return { h: 215, s: 14, l: Math.round(40 + (light / n) * 30) }; // a black and white picture: a soft cool white
  // the hue is the weighted mean of the winning bucket and its two neighbours, so it is not snapped to the middle of a bucket
  const prev = (best + BUCKETS - 1) % BUCKETS, next = (best + 1) % BUCKETS;
  const total = weight[best] + weight[prev] + weight[next];
  const centre = (best + 0.5) * STEP;
  const h = (centre * weight[best] + (centre - STEP) * weight[prev] + (centre + STEP) * weight[next]) / total;
  return glowOf(h, (sat[best] / weight[best]) * 100);
}

function read(id) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { try { resolve(dominant(img)); } catch { resolve(null); } };
    img.onerror = () => resolve(null);
    img.src = imageUrl(id);
  });
}

// The glow colour of a post: `pictureId` (its first picture, or null) and `fallbackHue` (used for a post with no picture).
// Returns { h, s, l }, or null while a picture is still being read (the glow fades in once there is a colour).
export function usePostColor(pictureId, fallbackHue) {
  const plain = glowOf(fallbackHue, 62);
  const [found, setFound] = useState(() => (pictureId && cache.has(pictureId) ? cache.get(pictureId) : undefined));
  useEffect(() => {
    if (!pictureId) { setFound(undefined); return undefined; }
    if (cache.has(pictureId)) { setFound(cache.get(pictureId)); return undefined; }
    let live = true;
    setFound(undefined);
    read(pictureId).then((c) => { cache.set(pictureId, c); if (live) setFound(c); });
    return () => { live = false; };
  }, [pictureId]);
  if (!pictureId) return plain;
  if (found === undefined) return null; // still reading
  return found || plain; // could not be read: the plain colour of the post
}
