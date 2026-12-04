import React, { Suspense, lazy, useState } from 'react';
import { DEFAULT_LOOK, totalMs } from './recap.js';
import { lightness } from './profilethemes.js';
import './recapshare.css';

// A recap shared into a chat (a recap:1: message, see recap.js) or to Posts: a poster with a play button. Pressing it opens the video over the page.
const RecapViewer = lazy(() => import('./RecapViewer.jsx'));

function posterStyle(look) {
  const light = look.colors.reduce((s, c) => s + lightness(c), 0) / look.colors.length > 0.4;
  return {
    backgroundImage: `linear-gradient(${look.angle}deg, ${look.colors.join(', ')})`,
    '--rc-ink': light ? '#14110d' : '#fbf8f1',
  };
}

function Art({ look, title }) {
  return (
    <span className="rs-thumb" style={posterStyle(look)}>
      <span className="rc-logo" aria-hidden="true"><i className="rc-mark" /><i className="rc-word" /></span>
      <span className="rs-title">{title}</span>
      <span className="rs-play" aria-hidden="true">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round"><path d="M6.5 5.5v13L17.5 12z" /></svg>
      </span>
    </span>
  );
}

export function RecapPoster({ look, title, label, onClick }) {
  return (
    <button type="button" className="rs-card" onClick={onClick} aria-label={`Play: ${title}`}>
      <Art look={look} title={title} />
      <span className="rs-meta"><b>Year in review</b><span>{label}</span></span>
    </button>
  );
}

function Viewer({ share, back, onClose }) {
  return <Suspense fallback={null}><RecapViewer share={share} back={back} onClose={onClose} /></Suspense>;
}

export function RecapShareCard({ share, back = 'Back to chat' }) {
  const [open, setOpen] = useState(false);
  const title = share.scenes[0].main.text || String(share.year);
  return (
    <>
      <RecapPoster look={share.look || DEFAULT_LOOK} title={title} label={`${totalMs(share.kind) / 1000} seconds`} onClick={() => setOpen(true)} />
      {open && <Viewer share={share} back={back} onClose={() => setOpen(false)} />}
    </>
  );
}

// A recap post in the feed: the poster fills the post like a picture does.
export function RecapReel({ share }) {
  const [open, setOpen] = useState(false);
  const title = share.scenes[0].main.text || String(share.year);
  return (
    <div className="rs-reel" onDoubleClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Play: ${title}`}>
        <Art look={share.look || DEFAULT_LOOK} title={title} />
      </button>
      {open && <Viewer share={share} back="Back to posts" onClose={() => setOpen(false)} />}
    </div>
  );
}

export default RecapShareCard;
