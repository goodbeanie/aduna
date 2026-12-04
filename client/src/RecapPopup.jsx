import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import { RecapSettings } from './Recap.jsx';
import './recapshare.css';

const CHECK_MS = 60_000;

// "Your year in review is here", shown once when the server says it is time: in January for the year that ended, or when a creator lined up a test.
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

  if (!popup) return null;
  const close = () => {
    api('/recap/popup/seen', { method: 'POST', body: { year: popup.year, test: popup.test, at: popup.at } }).catch(() => {});
    setPopup(null);
  };

  return createPortal(
    <div className="rs-back" role="dialog" aria-modal="true" aria-label="Year in review">
      <div className="rs-panel">
        {watching ? (
          <>
            <button type="button" className="btn ghost rs-exit" onClick={close}><Icon name="close" size={16} /> Close</button>
            <RecapSettings me={me} recap={popup} />
          </>
        ) : (
          <div className="rs-invite">
            <h2>Your {popup.year} on Aduna is here</h2>
            <p>See how your year went, and everyone's.</p>
            <button type="button" className="btn primary" autoFocus onClick={() => setWatching(true)}><Icon name="play" size={16} /> Watch</button>
            <button type="button" className="btn ghost" onClick={close}>Not now</button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
