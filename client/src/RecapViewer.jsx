import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui.jsx';
import { useLang } from './i18n.js';
import { DEFAULT_LOOK } from './recap.js';
import { Player, usePhone } from './Recap.jsx';
import './recapshare.css';

// The video of a shared recap (from a chat or a post), over the whole app. On a phone it fills the screen.
export default function RecapViewer({ share, back = 'Back to chat', onClose }) {
  const { lang } = useLang();
  const phone = usePhone();
  const exit = useRef(null);
  const scenes = useMemo(() => share.scenes.map((s) => (typeof s.main.count === 'number' || s.main.list ? { ...s, main: { ...s.main, lang } } : s)), [share, lang]);

  useEffect(() => {
    const was = document.activeElement;
    exit.current?.focus();
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = overflow; if (was && was.focus) was.focus(); };
  }, [onClose]);

  const button = <button ref={exit} type="button" className={'btn ghost ' + (phone ? 'rp-close' : 'rs-exit')} onClick={onClose}><Icon name="back" size={16} /> {back}</button>;
  const player = <Player scenes={scenes} year={share.year} kind={share.kind} look={share.look || DEFAULT_LOOK} songs={share.songs} received autoPlay immersive={phone} />;

  return createPortal(
    phone ? (
      <div className="rp-full" role="dialog" aria-modal="true" aria-label="Year in review">
        <div className="rc-head">{button}</div>
        {player}
      </div>
    ) : (
      <div className="rs-back" role="dialog" aria-modal="true" aria-label="Year in review" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="rs-panel">{button}{player}</div>
      </div>
    ),
    document.body,
  );
}
