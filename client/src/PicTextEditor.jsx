import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { COLORS, FONTS, MAX_LAYERS, MAX_LAYER_TEXT, drawLayers, layerHit, loadBitmap, newLayer, sizeOf } from './overlay.js';
import './pictext.css';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const PREVIEW_W = 1200;

// Text on the pictures of a new post, the way Instagram does it: add a piece of text, drag it, pinch to resize and turn it (sliders do the same with a mouse),
// and pick a font, a colour and an outline. items: [{ key, file, layers }]; onChange(key, layers) is called as things change; onClose() when they press Done.
export default function PicTextEditor({ items, start = 0, onChange, onClose }) {
  const [index, setIndex] = useState(Math.min(start, items.length - 1));
  const item = items[index];
  const layers = item.layers || [];
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const [sel, setSel] = useState(() => (layers.length ? layers[layers.length - 1].id : null));
  const selRef = useRef(sel);
  selRef.current = sel;
  const cur = layers.find((l) => l.id === sel) || null;
  const [focusText, setFocusText] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [ready, setReady] = useState(0); // bumps when a picture has loaded
  const stage = useRef(null);
  const canvas = useRef(null);
  const field = useRef(null);
  const bitmaps = useRef({});
  const ptrs = useRef(new Map());
  const drag = useRef(null); // { last: { x, y } } while one finger moves the selected text
  const pinch = useRef(null); // { dist, angle } while two fingers do

  useEffect(() => () => { for (const b of Object.values(bitmaps.current)) if (b && b.close) b.close(); }, []);
  useEffect(() => {
    if (bitmaps.current[item.key]) return undefined;
    let live = true;
    loadBitmap(item.file).then((b) => { bitmaps.current[item.key] = b; if (live) setReady((n) => n + 1); }).catch(() => {});
    return () => { live = false; };
  }, [item.key, item.file]);
  useEffect(() => { // the picture is shown as large as the space allows
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (focusText && field.current) { field.current.focus(); field.current.select(); setFocusText(false); } }, [focusText, cur]);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape' && !(e.target && e.target.tagName === 'TEXTAREA')) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);

  const bmp = bitmaps.current[item.key];
  const dims = bmp ? sizeOf(bmp) : { w: 4, h: 3 };
  const cw = Math.min(PREVIEW_W, dims.w || PREVIEW_W), ch = Math.max(1, Math.round(cw * (dims.h / (dims.w || 1))));
  const fit = Math.min(box.w / dims.w, box.h / dims.h) || 0;
  const shown = { w: Math.floor(dims.w * fit), h: Math.floor(dims.h * fit) };

  useEffect(() => {
    const c = canvas.current;
    if (!c || !bmp) return;
    if (c.width !== cw) c.width = cw;
    if (c.height !== ch) c.height = ch;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    drawLayers(ctx, cw, ch, layers, sel);
  }, [bmp, ready, layers, sel, cw, ch]);

  function save(next) { layersRef.current = next; onChange(item.key, next); }
  function patch(id, change) { save(layersRef.current.map((l) => (l.id === id ? { ...l, ...(typeof change === 'function' ? change(l) : change) } : l))); }
  function add() {
    if (layersRef.current.length >= MAX_LAYERS) return;
    const l = newLayer({ y: clamp(0.5 + (layersRef.current.length % 4) * 0.08, 0.1, 0.9) });
    save([...layersRef.current, l]);
    setSel(l.id);
    setFocusText(true);
  }
  function remove() {
    if (!cur) return;
    const rest = layersRef.current.filter((l) => l.id !== cur.id);
    save(rest);
    setSel(rest.length ? rest[rest.length - 1].id : null);
  }
  function go(by) {
    const k = clamp(index + by, 0, items.length - 1);
    if (k === index) return;
    const next = items[k].layers || [];
    setIndex(k);
    setSel(next.length ? next[next.length - 1].id : null);
  }

  const point = (e) => {
    const r = canvas.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.current.width, y: ((e.clientY - r.top) / r.height) * canvas.current.height };
  };
  const two = () => { const [a, b] = [...ptrs.current.values()]; return { dist: Math.hypot(b.x - a.x, b.y - a.y) || 1, angle: Math.atan2(b.y - a.y, b.x - a.x) }; };
  function down(e) {
    canvas.current.setPointerCapture(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 1) {
      const p = point(e), ctx = canvas.current.getContext('2d');
      const list = layersRef.current;
      let hit = null;
      for (let i = list.length - 1; i >= 0; i--) if (String(list[i].text || '').trim() && layerHit(ctx, list[i], canvas.current.width, canvas.current.height, p.x, p.y)) { hit = list[i]; break; }
      setSel(hit ? hit.id : null);
      selRef.current = hit ? hit.id : null;
      drag.current = hit ? { last: { x: e.clientX, y: e.clientY } } : null;
      pinch.current = null;
    } else if (ptrs.current.size === 2 && selRef.current) {
      drag.current = null;
      pinch.current = two();
    }
  }
  function move(e) {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const id = selRef.current;
    if (!id) return;
    const r = canvas.current.getBoundingClientRect();
    if (ptrs.current.size === 1 && drag.current) {
      const dx = (e.clientX - drag.current.last.x) / r.width, dy = (e.clientY - drag.current.last.y) / r.height;
      drag.current.last = { x: e.clientX, y: e.clientY };
      patch(id, (l) => ({ x: clamp(l.x + dx, 0, 1), y: clamp(l.y + dy, 0, 1) }));
    } else if (ptrs.current.size === 2 && pinch.current) {
      const now = two(), before = pinch.current;
      pinch.current = now;
      const turn = ((now.angle - before.angle) * 180) / Math.PI;
      patch(id, (l) => {
        let rot = l.rot + turn;
        while (rot > 180) rot -= 360;
        while (rot < -180) rot += 360;
        return { size: clamp(l.size * (now.dist / before.dist), 0.03, 0.4), rot };
      });
    }
  }
  function up(e) {
    ptrs.current.delete(e.pointerId);
    pinch.current = null;
    if (ptrs.current.size === 1 && selRef.current) { const [p] = [...ptrs.current.values()]; drag.current = { last: { x: p.x, y: p.y } }; }
    else drag.current = null;
  }
  function wheel(e) {
    if (!selRef.current) return;
    patch(selRef.current, (l) => ({ size: clamp(l.size * Math.exp(-e.deltaY * 0.001), 0.03, 0.4) }));
  }

  return (
    <div className="pte" role="dialog" aria-modal="true" aria-label="Add text to your picture">
      <header className="pte-top">
        {items.length > 1 ? (
          <div className="pte-nav">
            <button type="button" className="icon-btn" aria-label="Previous picture" disabled={index === 0} onClick={() => go(-1)}><Icon name="back" size={20} /></button>
            <span>Picture {index + 1} of {items.length}</span>
            <button type="button" className="icon-btn flip-x" aria-label="Next picture" disabled={index === items.length - 1} onClick={() => go(1)}><Icon name="back" size={20} /></button>
          </div>
        ) : <span className="pte-title">Add text</span>}
        <button type="button" className="btn primary pte-done" onClick={onClose}>Done</button>
      </header>
      <div className="pte-stage" ref={stage}>
        <canvas ref={canvas} className="pte-canvas" width={cw} height={ch} style={shown.w ? { width: shown.w + 'px', height: shown.h + 'px' } : undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel} />
      </div>
      <div className="pte-panel">
        <div className="pte-row pte-actions">
          <button type="button" className="btn" disabled={layers.length >= MAX_LAYERS} onClick={add}><b>Aa</b> Add text</button>
          {cur && <button type="button" className="btn ghost" onClick={remove}>Delete text</button>}
          {!cur && <span className="muted small">{layers.length ? 'Tap a piece of text to change it.' : 'Add text, then drag it. Pinch to resize and turn.'}</span>}
        </div>
        {cur && (
          <>
            <textarea ref={field} className="pte-text" rows={2} maxLength={MAX_LAYER_TEXT} value={cur.text} aria-label="Text" onChange={(e) => patch(cur.id, { text: e.target.value })} />
            <div className="pte-row pte-fonts" role="radiogroup" aria-label="Font">
              {FONTS.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={cur.font === f.id} className={'pte-font' + (cur.font === f.id ? ' on' : '')} style={{ fontFamily: f.css, fontWeight: f.weight }} onClick={() => patch(cur.id, { font: f.id })}>{f.label}</button>
              ))}
            </div>
            <div className="pte-row" role="radiogroup" aria-label="Text colour">
              <span className="pte-label">Colour</span>
              {COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={cur.color === c} aria-label={c} className={'pte-swatch' + (cur.color === c ? ' on' : '')} style={{ background: c }} onClick={() => patch(cur.id, { color: c })} />)}
              <input type="color" className="pte-custom" aria-label="Pick another colour" value={cur.color} onChange={(e) => patch(cur.id, { color: e.target.value })} />
            </div>
            <div className="pte-row" role="radiogroup" aria-label="Outline colour">
              <span className="pte-label">Outline</span>
              <button type="button" role="radio" aria-checked={cur.stroke === 0} className={'pte-swatch none' + (cur.stroke === 0 ? ' on' : '')} aria-label="No outline" title="No outline" onClick={() => patch(cur.id, { stroke: 0 })} />
              {COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={cur.stroke > 0 && cur.strokeColor === c} aria-label={'Outline ' + c} className={'pte-swatch' + (cur.stroke > 0 && cur.strokeColor === c ? ' on' : '')} style={{ background: c }} onClick={() => patch(cur.id, (l) => ({ strokeColor: c, stroke: l.stroke > 0 ? l.stroke : 0.14 }))} />)}
            </div>
            {cur.stroke > 0 && (
              <label className="pte-slider"><span>Thickness</span>
                <input type="range" min="0.02" max="0.4" step="0.01" value={cur.stroke} onChange={(e) => patch(cur.id, { stroke: Number(e.target.value) })} />
              </label>
            )}
            <label className="pte-slider"><span>Size</span>
              <input type="range" min="0.03" max="0.4" step="0.005" value={cur.size} onChange={(e) => patch(cur.id, { size: Number(e.target.value) })} />
            </label>
            <label className="pte-slider"><span>Turn</span>
              <input type="range" min="-180" max="180" step="1" value={Math.round(cur.rot)} onChange={(e) => patch(cur.id, { rot: Number(e.target.value) })} />
              <button type="button" className="btn ghost pte-reset" disabled={Math.round(cur.rot) === 0} onClick={() => patch(cur.id, { rot: 0 })}>Straighten</button>
            </label>
          </>
        )}
      </div>
    </div>
  );
}
