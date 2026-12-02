import React, { useEffect, useState } from 'react';
import { Icon } from './ui.jsx';
import { clearDone, discardPost, onUploadChange, retryPost, uploadState } from './postupload.js';
import './uploadbar.css';

// The bar on the feed while a new post goes up in the background (postupload.js). `done(post)` puts the finished post on top of the feed.
export default function UploadBar({ done }) {
  const [s, setS] = useState(uploadState);
  useEffect(() => onUploadChange(setS), []);
  useEffect(() => { // "Posted" goes away by itself
    if (!s || s.status !== 'done') return undefined;
    const t = setTimeout(clearDone, 2500);
    return () => clearTimeout(t);
  }, [s]);
  if (!s) return null;
  const failed = s.status === 'error', ok = s.status === 'done';
  return (
    <div className={'upb' + (failed ? ' bad' : '') + (ok ? ' ok' : '')} role="status" aria-live="polite">
      {s.preview ? <img className="upb-thumb" src={s.preview} alt="" /> : <span className="upb-thumb none"><Icon name={failed ? 'alert' : 'camera'} size={18} /></span>}
      <div className="upb-main">
        <div className="upb-line">
          <b>{failed ? s.label : ok ? 'Posted' : s.label + '…'}</b>
          {!failed && <span className="upb-pct">{Math.round(s.percent)}%</span>}
        </div>
        {failed ? <span className="upb-err">{s.error}</span> : (
          <div className="upb-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(s.percent)} aria-label="Post upload"><span style={{ width: Math.max(2, s.percent) + '%' }} /></div>
        )}
      </div>
      {failed && (
        <div className="upb-actions">
          <button type="button" className="btn primary" onClick={() => retryPost(done)}>Try again</button>
          <button type="button" className="btn ghost" onClick={discardPost}>Discard</button>
        </div>
      )}
    </div>
  );
}
