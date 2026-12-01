import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { DialogHost } from './Dialogs.jsx';
import { hasFeature } from './features.js';
import Posts, { postIdFromPath, profileIdFromPath } from './Posts.jsx';
import Analytics from './Analytics.jsx';
import './posts.css';

// /posts, /posts/<id> and /posts/u/<id>: the Posts feed on its own page, outside the app shell.
const toApp = () => location.assign('/app');

function Note({ children }) {
  return <div className="posts-page"><div className="posts-page-note">{children}<a className="btn primary" href="/app">Open Aduna</a></div></div>;
}

export default function PostsPage() {
  if (/^\/posts\/analytics\/?$/.test(location.pathname)) return <div className="posts-page"><Analytics /></div>;
  return <FeedPage />;
}

function FeedPage() {
  const [me, setMe] = useState(null);
  const [servers, setServers] = useState([]);
  const [state, setState] = useState('loading'); // loading | ready | signedout | off | error
  const start = React.useMemo(() => {
    const postId = postIdFromPath(location.pathname), profileId = profileIdFromPath(location.pathname);
    return postId ? { postId } : profileId ? { profileId } : null;
  }, []);

  useEffect(() => {
    document.title = 'Posts - Aduna';
    let live = true;
    (async () => {
      try {
        const { user } = await api('/me');
        if (!live) return;
        if (!hasFeature(user, 'social-posts')) { setState('off'); return; }
        setMe(user);
        setState('ready');
        api('/servers').then((r) => { if (live) setServers(r.servers || []); }).catch(() => {});
      } catch (e) {
        if (live) setState(e.status === 401 ? 'signedout' : 'error');
      }
    })();
    return () => { live = false; };
  }, []);

  if (state === 'loading') return <div className="posts-page"><p className="muted pst-note">Loading…</p></div>;
  if (state === 'signedout') return <Note><p>Log in to see posts.</p></Note>;
  if (state === 'off') return <Note><p>Posts is not available yet.</p></Note>;
  if (state === 'error') return <Note><p>Could not load Posts. Try again in a moment.</p></Note>;
  return (
    <div className="posts-page">
      <Posts home="/posts" me={me} servers={servers} start={start} onBack={toApp} onShop={toApp} onAnalytics={me.creator ? () => location.assign('/posts/analytics') : undefined} />
      <DialogHost />
    </div>
  );
}
