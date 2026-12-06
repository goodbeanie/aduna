import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import { DialogHost } from './Dialogs.jsx';
import { DeveloperSettings } from './Bots.jsx';
import { DeveloperThemes } from './DevThemes.jsx';
import { ArtistSettings } from './Artist.jsx';
import './toolpages.css';

// /dev (bots and themes) and /art (shop items): the Developer and Artist screens that used to be tabs in Settings, each on a page of its own, outside the app shell.
// The screens are the same ones, so the rules and the look are unchanged; this file only gives them a page, loads the signed-in person for them, and points
// anyone who is signed out back to the app's sign-in (the server also sends them there before the page loads).
const PAGES = {
  dev: { title: 'Developer', doc: 'Developer - Aduna' },
  art: { title: 'Artist', doc: 'Artist - Aduna' },
};

export default function ToolPage({ kind }) {
  const page = PAGES[kind] || PAGES.dev;
  const [me, setMe] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | error

  useEffect(() => {
    document.title = page.doc;
    let live = true;
    api('/me').then(({ user }) => { if (live) { setMe(user); setState('ready'); } }).catch((e) => {
      if (e.status === 401) { location.replace('/app'); return; }
      if (live) setState('error');
    });
    return () => { live = false; };
  }, [page.doc]);

  return (
    <div className="tp-page">
      <header className="tp-head">
        <a className="tp-back" href="/app"><Icon name="back" size={18} /><span>Back to Aduna</span></a>
      </header>
      <main className="settings-content tp-content">
        <h1>{page.title}</h1>
        {state === 'loading' && <p className="muted">Loading…</p>}
        {state === 'error' && <p className="error-text">Could not load this page. <button type="button" className="linkish" onClick={() => location.reload()}>Try again</button></p>}
        {state === 'ready' && kind === 'art' && <ArtistSettings me={me} />}
        {state === 'ready' && kind !== 'art' && (
          <>
            <DeveloperSettings me={me} onSaved={(u) => setMe((m) => ({ ...m, ...u }))} />
            <DeveloperThemes me={me} />
          </>
        )}
      </main>
      <DialogHost />
    </div>
  );
}
