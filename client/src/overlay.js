// Text on a picture in a new post. A layer is { id, text, x, y, size, rot, font, color, stroke, strokeColor }:
// x and y are the middle of the text as a share of the picture (0 to 1), size is the letter height as a share of the picture's width, rot is in degrees,
// stroke is the outline thickness as a share of the letter height (0 = none). Everything is a share of the picture, so the preview and the
// full size picture look the same.
export const FONTS = [
  { id: 'classic', label: 'Classic', css: '"Helvetica Neue", Helvetica, Arial, sans-serif', weight: 800 },
  { id: 'serif', label: 'Serif', css: 'Georgia, "Times New Roman", serif', weight: 700 },
  { id: 'impact', label: 'Impact', css: 'Impact, "Arial Narrow Bold", Haettenschweiler, sans-serif', weight: 400 },
  { id: 'type', label: 'Typewriter', css: '"Courier New", Courier, monospace', weight: 700 },
  { id: 'script', label: 'Script', css: '"Brush Script MT", "Segoe Script", "Snell Roundhand", cursive', weight: 400 },
  { id: 'round', label: 'Round', css: '"Trebuchet MS", Verdana, sans-serif', weight: 700 },
];
export const COLORS = ['#ffffff', '#000000', '#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2', '#ff6ab0'];
export const MAX_LAYERS = 8;
export const MAX_LAYER_TEXT = 120;
const LINE = 1.18;

let seq = 0;
export function newLayer(over = {}) {
  return { id: 'l' + ++seq + '-' + Date.now().toString(36), text: 'Text', x: 0.5, y: 0.5, size: 0.1, rot: 0, font: 'classic', color: '#ffffff', stroke: 0, strokeColor: '#000000', ...over };
}

export const fontOf = (id) => FONTS.find((f) => f.id === id) || FONTS[0];
export const hasText = (layers) => Array.isArray(layers) && layers.some((l) => l && String(l.text || '').trim());

function setFont(ctx, layer, W) {
  const f = fontOf(layer.font);
  const px = Math.max(4, layer.size * W);
  ctx.font = `${f.weight} ${px}px ${f.css}`;
  return px;
}

// The box a layer covers before it is moved and turned, in pixels of a picture W wide.
export function layerBox(ctx, layer, W) {
  const px = setFont(ctx, layer, W);
  const lines = String(layer.text || '').split('\n');
  let w = 0;
  for (const line of lines) w = Math.max(w, ctx.measureText(line || ' ').width);
  return { w, h: lines.length * px * LINE, px };
}

// Draws the layers on a canvas that already has the picture on it. `selected` (preview only) is the id of the layer that gets a dashed frame.
export function drawLayers(ctx, W, H, layers, selected = null) {
  for (const layer of layers) {
    if (!String(layer.text || '').trim()) continue;
    const { w, h, px } = layerBox(ctx, layer, W);
    ctx.save();
    ctx.translate(layer.x * W, layer.y * H);
    ctx.rotate((layer.rot * Math.PI) / 180);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    const lines = String(layer.text).split('\n');
    lines.forEach((line, i) => {
      const y = (i - (lines.length - 1) / 2) * px * LINE;
      if (layer.stroke > 0) {
        ctx.lineWidth = Math.max(1, layer.stroke * px);
        ctx.strokeStyle = layer.strokeColor;
        ctx.strokeText(line, 0, y);
      }
      ctx.fillStyle = layer.color;
      ctx.fillText(line, 0, y);
    });
    if (selected === layer.id) {
      ctx.setLineDash([Math.max(4, W * 0.012), Math.max(4, W * 0.01)]);
      ctx.lineWidth = Math.max(1.5, W * 0.003);
      ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.shadowColor = 'rgba(0,0,0,.6)';
      ctx.shadowBlur = 3;
      const pad = px * 0.25;
      ctx.strokeRect(-w / 2 - pad, -h / 2 - pad * 0.5, w + pad * 2, h + pad);
    }
    ctx.restore();
  }
}

// Is the point (x, y), in pixels of a picture W wide and H tall, on this layer?
export function layerHit(ctx, layer, W, H, x, y) {
  const { w, h, px } = layerBox(ctx, layer, W);
  const a = (-layer.rot * Math.PI) / 180;
  const dx = x - layer.x * W, dy = y - layer.y * H;
  const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
  const pad = Math.max(px * 0.35, W * 0.02);
  return Math.abs(lx) <= w / 2 + pad && Math.abs(ly) <= h / 2 + pad;
}

export async function loadBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* the image element below reads it */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not read that picture'));
      img.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
}

export const sizeOf = (src) => ({ w: src.naturalWidth || src.width, h: src.naturalHeight || src.height });

// The picture with its text on it, as a JPEG File (long side at most maxSide). null when there is no text to draw.
export async function flatten(file, layers, maxSide = 2048, quality = 0.9) {
  if (!hasText(layers)) return null;
  const src = await loadBitmap(file);
  const { w, h } = sizeOf(src);
  const k = Math.min(1, maxSide / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(src, 0, 0, W, H);
  if (src.close) src.close();
  drawLayers(ctx, W, H, layers);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Could not add the text to that picture');
  return new File([blob], 'post.jpg', { type: 'image/jpeg' });
}
