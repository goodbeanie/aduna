import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import { RecapSettings } from './Recap.jsx';
import './recapshare.css';

const CHECK_MS = 60_000;

// "Your year in review is here", shown once when the server says it is time: from 25 December at 12:00 am Vancouver time for that year, or when a creator lined up a test.
// First a slim bar across the top of the page (nothing is blocked); Watch opens the recap fullscreen.
export default function RecapPopup({ me }) {
  const [popup, setPopup] = useState(null);
  const [watching, setWatching] = useState(false);
  const waiting = !popup;

  useEffect(() => {
    if (!waiting) return undefined;
    let dead = false;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      api('/recap/popup').then((r) => { if (!dead && r.popup) { setWatching(false); setPopup(r.popup); } }).catch(() => {});
    };
    const first = setTimeout(check, 2500);
    const every = setInterval(check, CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => { dead = true; clearTimeout(first); clearInterval(every); document.removeEventListener('visibilitychange', check); };
  }, [waiting]);

  const close = () => {
    if (!popup) return;
    api('/recap/popup/seen', { method: 'POST', body: { year: popup.year, test: popup.test, at: popup.at } }).catch(() => {});
    setPopup(null);
  };

  // Escape closes the fullscreen recap
  useEffect(() => {
    if (!watching) return undefined;
    const key = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!popup) return null;

  if (!watching) {
    return createPortal(
      <div className="rp-bar" role="region" aria-label="Year in review">
        <span className="rp-bar-ico" aria-hidden="true"><Icon name="play" size={16} /></span>
        <span className="rp-bar-text">
          <b>Your {popup.year} on Aduna is here</b>
          <span className="rp-bar-sub"> See how your year went, and everyone's.</span>
        </span>
        <button type="button" className="btn primary rp-bar-watch" onClick={() => setWatching(true)}><Icon name="play" size={14} /> Watch</button>
        <button type="button" className="icon-btn rp-bar-x" onClick={close} aria-label="Not now" title="Not now"><Icon name="close" size={16} /></button>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div className="rp-full" role="dialog" aria-modal="true" aria-label="Year in review">
      <RecapSettings
        me={me}
        recap={popup}
        immersive
        header={<button type="button" className="btn ghost rp-close" onClick={close}><Icon name="close" size={16} /> Close</button>}
      />
    </div>,
    document.body,
  );
}
