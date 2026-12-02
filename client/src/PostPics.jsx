import React, { useCallback, useRef, useState } from 'react';
import { Icon } from './ui.jsx';
import { imageUrl } from './image.js';
import './postpics.css';

// Several pictures in one post (PostCard.jsx draws a single picture the way it always did and uses this from two on).
//
// The pictures sit side by side in a row that scrolls sideways and snaps to each one, so a phone swipes between them natively. On a computer the
// buttons on the left and right scroll it (they are hidden on touch screens), and the arrow keys do too while the row has focus. A bar of dots (the feed:
// a row of segments across the top of the picture) says which one you are on, and a tap on one jumps to it.
//
// usePics(count) holds what the row, the buttons and the dots share. PicStrip draws the row and the dots. PicArrows draws the buttons: the feed puts them
// outside the picture (PostCard places them next to the frame), the card puts them over the edges of the row (PicStrip with `arrows`).
export const MAX_PICS = 10; // LIMITS.images in server/posts.js

// The pictures of a post as [{ id, width, height }]: posts made before there could be several only have image / width / height.
export const picsOf = (post) => (Array.isArray(post.images) && post.images.length ? post.images : post.image ? [{ id: post.image, width: post.width || 0, height: post.height || 0 }] : []);

export function usePics(count) {
  const ref = useRef(null);
  const [index, setIndex] = useState(0);
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el || !el.clientWidth) return;
    const k = Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / el.clientWidth)));
    setIndex((cur) => (cur === k ? cur : k));
  }, [count]);
  const go = useCallback((n) => {
    const el = ref.current;
    if (!el) return;
    const k = Math.max(0, Math.min(count - 1, n));
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: k * el.clientWidth, behavior: calm ? 'auto' : 'smooth' });
  }, [count]);
  return { ref, index, count, onScroll, go };
}

export function PicArrows({ state }) {
  const { index, count, go } = state;
  return (
    <>
      <button type="button" className="pp-arrow prev" title="Previous picture" aria-label="Previous picture" disabled={index <= 0} onClick={() => go(index - 1)}><Icon name="back" size={24} /></button>
      <button type="button" className="pp-arrow next" title="Next picture" aria-label="Next picture" disabled={index >= count - 1} onClick={() => go(index + 1)}><Icon name="back" size={24} /></button>
    </>
  );
}

// variant 'reel': fills its parent (the feed's stage) and shows each picture whole over a blurred copy of itself. variant 'card': as wide as the post, each
// picture at its own shape (the row is as tall as the tallest, shorter ones sit in the middle).
export function PicStrip({ pics, state, variant = 'card', arrows = false }) {
  const { ref, index, count, onScroll, go } = state;
  const key = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    go(index + (e.key === 'ArrowRight' ? 1 : -1));
  };
  return (
    <div className={'pp pp-' + variant}>
      <div className="pp-strip" ref={ref} onScroll={onScroll} onKeyDown={key} tabIndex={0} role="group" aria-roledescription="carousel" aria-label={`${count} pictures`}>
        {pics.map((p, k) => (
          <div className="pp-slide" key={p.id} role="group" aria-roledescription="slide" aria-label={`Picture ${k + 1} of ${count}`}>
            {variant === 'reel' ? (
              <>
                <img className="rl-bg" src={imageUrl(p.id)} alt="" aria-hidden="true" loading={k < 2 ? 'eager' : 'lazy'} draggable="false" />
                <img className="rl-pic" src={imageUrl(p.id)} alt="" loading={k < 2 ? 'eager' : 'lazy'} draggable="false" />
              </>
            ) : (
              <img className="pp-img" src={imageUrl(p.id)} width={p.width || undefined} height={p.height || undefined} style={p.width && p.height ? { aspectRatio: `${p.width} / ${p.height}` } : undefined} alt="" loading={k < 2 ? 'eager' : 'lazy'} draggable="false" />
            )}
          </div>
        ))}
      </div>
      <span className="pp-count" aria-hidden="true">{index + 1}/{count}</span>
      <div className="pp-dots" role="tablist" aria-label="Pictures">
        {pics.map((p, k) => (
          <button key={p.id} type="button" role="tab" className={'pp-dot' + (k === index ? ' on' : '')} aria-selected={k === index} aria-label={`Picture ${k + 1} of ${count}`} onClick={() => go(k)} />
        ))}
      </div>
      {arrows && <PicArrows state={state} />}
    </div>
  );
}
