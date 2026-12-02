import React, { useEffect, useRef, useState } from 'react';
import { useLang } from './i18n.js';
import { useConnection, retryNow } from './connection.js';
import { useNotice, noticeText, useNoticeRefresh } from './statusNotice.js';
import { isDesktopApp } from './notify.js';
import './connection.css';

// One banner at the top of the screen for everything about reaching the server.
//   notice         a message posted from the status site's admin page (maintenance, a crash, a restart). Stays until it is cleared there.
//                  In the desktop app it goes in the middle of the window's title bar instead (desktop/titlebar.html); older installs without that still show it here.
//   offline        the device has no network: shown at once
//   reconnecting   the live connection dropped but the device is online: shown after a short wait, so a blink of a second
//                  (a phone waking up, a server restart) does not flash a warning; has a "Retry now" button
//   back           shown for a moment after things recover, so people know it worked
// When a notice and a connection state are both there, the notice is the main line and the state sits under it.
// It says nothing at all while everything is fine.
const WAIT_MS = 2500;
const BACK_MS = 2200;

export function ConnectionBar() {
  const { t } = useLang();
  const { offline, down } = useConnection();
  const notice = useNotice();
  const inTitleBar = isDesktopApp() && typeof window.adunaDesktop.statusBar === 'function';
  const pageNotice = inTitleBar ? null : notice;
  const bad = offline ? 'offline' : down ? 'reconnecting' : null;
  const [shown, setShown] = useState(null);
  const shownRef = useRef(null);
  const show = (v) => { shownRef.current = v; setShown(v); };
  useNoticeRefresh(bad);

  const barKind = notice ? notice.kind || (notice.down ? 'down' : 'warn') : '';
  const barText = notice ? noticeText(notice, t) : '';
  useEffect(() => {
    if (inTitleBar) window.adunaDesktop.statusBar(barText ? { kind: barKind, text: barText } : null);
  }, [inTitleBar, barKind, barText]);
  useEffect(() => () => { if (inTitleBar) window.adunaDesktop.statusBar(null); }, [inTitleBar]);

  useEffect(() => {
    if (bad === 'offline') { show('offline'); return undefined; }
    if (bad === 'reconnecting') {
      if (shownRef.current) { show('reconnecting'); return undefined; } // already telling them something: keep it right
      const id = setTimeout(() => show('reconnecting'), WAIT_MS);
      return () => clearTimeout(id);
    }
    if (!shownRef.current) return undefined; // it was only a blink: nothing was shown, nothing to take back
    show('back');
    const id = setTimeout(() => show(null), BACK_MS);
    return () => clearTimeout(id);
  }, [bad]);

  const state = shown === 'offline' ? t('connOffline') : shown === 'back' ? t('connBack') : shown ? t('connReconnecting') : '';
  const cls = ['conn-bar'];
  if (pageNotice) cls.push('has-notice', 'notice-' + (pageNotice.kind || (pageNotice.down ? 'down' : 'warn')));
  if (shown) cls.push(shown);
  return (
    <div className="conn-wrap" role="status" aria-live="polite">
      {(pageNotice || shown) && (
        <div className={cls.join(' ')}>
          <span className="conn-dot" aria-hidden="true" />
          <span className="conn-text">
            <span>{pageNotice ? noticeText(pageNotice, t) : state}</span>
            {pageNotice && state && <span className="conn-sub">{state}</span>}
          </span>
          {shown === 'reconnecting' && <button type="button" className="btn primary conn-retry" onClick={retryNow}>{t('connRetry')}</button>}
        </div>
      )}
    </div>
  );
}
