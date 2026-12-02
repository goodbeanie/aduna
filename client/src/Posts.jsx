import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Banner, Icon } from './ui.jsx';
import { requireClean } from './nsfw.js';
import { toast } from './Dialogs.jsx';
import PostCard from './PostCard.jsx';
import { FollowButton, PeopleModal, StatsRow, useProfile, withFollow } from './ProfileStats.jsx';
import { nameOf } from './postfmt.js';
import './posts.css';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024; // LIMITS.imageBytes in server/posts.js
const MAX_TEXT = 2000;

const POST_PATH = /^\/posts\/([A-Za-z0-9_-]{1,64})\/?$/;
export const postIdFromPath = (path) => POST_PATH.exec(path)?.[1] || null;
const PROFILE_PATH = /^\/posts\/u\/([^/]{1,64})\/?$/;
export const profileIdFromPath = (path) => { const id = PROFILE_PATH.exec(path)?.[1]; return id ? decodeURIComponent(id) : null; };

// The address bar follows the post that is open, without adding history entries (the phone Back stack in useBackStack.js counts them).
function setAddress(url) {
  if (location.pathname === url) return;
  try { history.replaceState(history.state, '', url); } catch { /* the page still switches */ }
}

async function uploadPicture(file) {
  await requireClean(file);
  const res = await fetch('/api/posts/image', { method: 'PUT', headers: { 'Content-Type': file.type, 'X-Aduna-Safety': '1' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.image;
}

const focusComposer = () => { const t = document.querySelector('.pst-composer textarea'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } };

function Composer({ me, servers, onPosted }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [pic, setPic] = useState(null); // uploaded already, waiting for the post
  const [attach, setAttach] = useState(null);
  const [picker, setPicker] = useState(false);
  const [shop, setShop] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef(null);
  const area = useRef(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => { // the box grows with what is typed
    const t = area.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 280) + 'px';
  }, [text]);

  function choose(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!TYPES.includes(f.type)) return setErr('Choose a PNG, JPEG or WebP picture');
    if (f.size > MAX_BYTES) return setErr(`That picture is too big (max ${MAX_BYTES / 1024 / 1024} MB)`);
    setErr(''); discard(); setFile(f); setPreview(URL.createObjectURL(f));
  }
  function discard() {
    if (pic) api(`/posts/image/${pic.id}`, { method: 'DELETE' }).catch(() => {});
    setPic(null); setFile(null); setPreview('');
  }
  async function openPicker() {
    setPicker(!picker);
    if (!shop) api('/credits').then((r) => setShop(r.shop || [])).catch(() => setShop([]));
  }
  async function submit() {
    setBusy(true); setErr('');
    try {
      let image = pic;
      if (file && !image) { image = await uploadPicture(file); setPic(image); }
      const r = await api('/posts', { method: 'POST', body: { text, image: image ? image.id : null, attach: attach ? { kind: attach.kind, id: attach.id } : null } });
      setText(''); setFile(null); setPreview(''); setPic(null); setAttach(null); setPicker(false);
      onPosted(r.post);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const ready = (text.trim() || file) && !busy;
  const nearLimit = text.length > MAX_TEXT * 0.8;
  return (
    <div className="pst-composer">
      <Avatar user={me} size={40} />
      <div className="pst-composer-main">
        <textarea ref={area} rows={1} maxLength={MAX_TEXT} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="What’s on your mind? Use #tags and @names." aria-label="Write a post" />
        {preview && (
          <div className="pst-preview">
            <img src={preview} alt="" />
            <button className="icon-btn" title="Remove picture" aria-label="Remove picture" disabled={busy} onClick={discard}><Icon name="close" size={16} /></button>
          </div>
        )}
        {attach && <div className="pst-chip"><Icon name={attach.kind === 'server' ? 'users' : 'bag'} size={14} /> {attach.label}<button className="icon-btn" title="Remove" aria-label="Remove attachment" onClick={() => setAttach(null)}><Icon name="close" size={13} /></button></div>}
        {picker && (
          <div className="pst-picker">
            <div className="pst-picker-col">
              <h5>Your servers</h5>
              {servers.length === 0 && <p className="muted small">You are not in any server.</p>}
              {servers.map((s) => <button key={s.id} onClick={() => { setAttach({ kind: 'server', id: s.id, label: s.name }); setPicker(false); }}>{s.name}</button>)}
            </div>
            <div className="pst-picker-col">
              <h5>In the shop</h5>
              {shop === null && <p className="muted small">Loading…</p>}
              {shop && shop.length === 0 && <p className="muted small">Nothing in the shop.</p>}
              {shop && shop.map((i) => <button key={i.id} onClick={() => { setAttach({ kind: 'item', id: i.id, label: i.name }); setPicker(false); }}>{i.name}</button>)}
            </div>
          </div>
        )}
        {err && <div className="error">{err}</div>}
        <div className="pst-composer-foot">
          <input ref={input} type="file" accept={TYPES.join(',')} hidden onChange={choose} />
          <button type="button" className="pst-tool" disabled={busy} onClick={() => input.current.click()}><Icon name="camera" size={18} /> Picture</button>
          <button type="button" className="pst-tool" disabled={busy} onClick={openPicker} aria-expanded={picker}><Icon name="link" size={18} /> Attach</button>
          <span className="pst-grow" />
          {nearLimit && <span className="pst-count" aria-live="polite">{MAX_TEXT - text.length} left</span>}
          <button type="button" className="btn primary" disabled={!ready} onClick={submit}>{busy ? 'Posting…' : 'Post'}</button>
        </div>
      </div>
    </div>
  );
}

// What a list shows when there is nothing to show: what it means and, where there is one, the next thing to do.
function Empty({ title, body, action }) {
  return (
    <div className="pst-empty">
      <span className="pst-empty-ic"><Icon name="camera" size={22} /></span>
      <h4>{title}</h4>
      {body && <p className="muted">{body}</p>}
      {action && <button type="button" className="btn" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="pst-list" role="status" aria-label="Loading posts">
      {[0, 1, 2].map((i) => <div key={i} className="pst-skel" aria-hidden="true"><span className="pst-skel-av" /><span className="pst-skel-lines"><i /><i /><i /></span></div>)}
    </div>
  );
}

// A list of posts, newest first, fetched `query` at a time. `added` is a post the composer just made (it goes on top without a reload).
// `empty` is what shows when there are none: a string, or { title, body, action: { label, onClick } }.
function Feed({ query, empty, added, post }) {
  const [posts, setPosts] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);

  useEffect(() => {
    const my = ++seq.current;
    setState('loading'); setPosts([]); setNext(null);
    api('/posts?' + query)
      .then((r) => { if (my !== seq.current) return; setPosts(r.posts); setNext(r.next); setState('ready'); })
      .catch((e) => { if (my !== seq.current) return; setErr(e.message); setState('error'); });
  }, [query]);

  useEffect(() => { if (added) setPosts((l) => (l.some((x) => x.id === added.id) ? l : [added, ...l])); }, [added]);

  async function loadMore() {
    const my = seq.current;
    setMore(true);
    try { const r = await api(`/posts?${query}&before=${encodeURIComponent(next)}`); if (my === seq.current) { setPosts((p) => [...p, ...r.posts]); setNext(r.next); } }
    catch (e) { toast(e.message, 'error'); }
    setMore(false);
  }
  const replace = (p) => setPosts((l) => l.map((x) => (x.id === p.id ? p : x)));
  const setFollowing = (id, following) => setPosts((l) => l.map((x) => (x.author && x.author.id === id ? { ...x, following } : x)));
  const emptyProps = typeof empty === 'string' ? { title: empty } : empty;

  return (
    <>
      {state === 'loading' && <Skeleton />}
      {state === 'error' && <div className="error">{err}</div>}
      {state === 'ready' && posts.length === 0 && <Empty {...emptyProps} />}
      {posts.length > 0 && (
        <div className="pst-list">
          {posts.map((p) => <PostCard key={p.id} post={p} onChange={replace} onRemoved={(id) => setPosts((l) => l.filter((x) => x.id !== id))} onFollow={setFollowing} {...post} />)}
        </div>
      )}
      {state === 'ready' && next && <div className="pst-more"><button className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button></div>}
    </>
  );
}

// One post on its own page (what a shared link opens), with its comments open.
function PostPage({ id, post: handlers, onGone }) {
  const [post, setPost] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setPost(null); setErr('');
    api('/posts/' + encodeURIComponent(id)).then((r) => { if (live) setPost(r.post); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [id]);
  if (err) return <div className="pst-gone"><p className="muted">{err}</p><button className="btn" onClick={onGone}>Back to posts</button></div>;
  if (!post) return <Skeleton />;
  return <div className="pst-list"><PostCard post={post} startOpen onChange={setPost} onRemoved={onGone} onFollow={(_, following) => setPost((p) => ({ ...p, following }))} {...handlers} /></div>;
}

// A person's page: banner, picture, the numbers, Follow, and their posts.
function Profile({ id, me, servers, post, onFullProfile, onPerson }) {
  const { data, setData, error } = useProfile(id);
  const [people, setPeople] = useState(null); // 'followers' | 'following'
  const [added, setAdded] = useState(null);
  if (error) return <div className="pst-gone"><p className="muted">{error}</p></div>;
  if (!data) return <Skeleton />;
  const u = data.user;
  const self = u.id === me.id;
  const afterPost = (p) => { setAdded(p); setData((d) => (d ? { ...d, stats: { ...d.stats, posts: d.stats.posts + 1 } } : d)); };
  return (
    <>
      <section className="pf-head">
        <Banner user={u} />
        <div className="pf-top">
          <div className="pf-avatar"><Avatar user={u} size={88} play /></div>
          <div className="pf-actions">
            {!self && <FollowButton userId={u.id} following={data.followedByMe} followsMe={data.followsMe} onChange={(f, n) => setData((d) => withFollow(d, f, n))} />}
            {onFullProfile && <button type="button" className="btn" onClick={() => onFullProfile(u.id)}>Profile card</button>}
          </div>
        </div>
        <div className="pf-info">
          <h2>{nameOf(u)}</h2>
          <div className="muted">@{u.username}{u.pronouns ? ` · ${u.pronouns}` : ''}</div>
          {u.bio && <p className="pf-bio">{u.bio}</p>}
          <StatsRow stats={data.stats} onFollowers={() => setPeople('followers')} onFollowing={() => setPeople('following')} />
        </div>
      </section>
      {self && <Composer me={me} servers={servers} onPosted={afterPost} />}
      <Feed query={'scope=user&user=' + encodeURIComponent(u.id)} empty={self ? { title: 'You have not posted yet', body: 'Posts you write show up here, newest first.' } : { title: 'Nothing posted yet' }} added={added} post={post} />
      {people && <PeopleModal userId={u.id} kind={people} meId={me.id} onClose={() => setPeople(null)} onUser={onPerson} />}
    </>
  );
}

// The panel beside the feed on wide screens: who you are on Posts, your numbers, and the way to your own page and your analytics.
function SideCard({ me, onProfile, onAnalytics }) {
  const { data } = useProfile(me.id);
  return (
    <aside className="pst-side" aria-label="Your profile">
      <div className="pst-me">
        <button type="button" className="pst-me-who" onClick={onProfile}>
          <Avatar user={me} size={48} />
          <span><b>{nameOf(me)}</b><span className="muted small">@{me.username}</span></span>
        </button>
        {data && <StatsRow stats={data.stats} />}
        <div className="pst-me-links">
          <button type="button" className="pst-link" onClick={onProfile}><Icon name="user" size={16} /> Your posts</button>
          {onAnalytics && <button type="button" className="pst-link" onClick={onAnalytics}><Icon name="trend" size={16} /> Analytics</button>}
        </div>
      </div>
    </aside>
  );
}

const TABS = [['all', 'Everyone'], ['following', 'Following'], ['friends', 'Friends']];

// The Posts page. `start` opens it on one post ({ postId }) or one person ({ profileId }); otherwise it shows the feed.
// onUser(id) opens the full profile card, onShop() the shop. home is the address of the feed: '/posts' when this is its own page, '/app' inside the app.
export default function Posts({ onBack, servers, me, onUser, onShop, onAnalytics, start, home = '/app' }) {
  const own = home === '/posts';
  const [route, setRoute] = useState(() => (start?.postId ? { kind: 'post', id: start.postId } : start?.profileId ? { kind: 'profile', id: start.profileId } : { kind: 'feed' }));
  const [tab, setTab] = useState('all');
  const [added, setAdded] = useState(null);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  useEffect(() => () => { if (!own && postIdFromPath(location.pathname)) setAddress('/app'); }, [own]);

  const showFeed = () => { setRoute({ kind: 'feed' }); setAddress(home); };
  const showPost = (id) => { setRoute({ kind: 'post', id }); setAddress('/posts/' + id); };
  const showProfile = (id) => {
    setRoute({ kind: 'profile', id });
    if (own) setAddress('/posts/u/' + encodeURIComponent(id));
    else if (postIdFromPath(location.pathname)) setAddress('/app');
  };
  const go = (href) => { const id = postIdFromPath(href); if (id) showPost(id); };
  const searchTag = (tag) => { setTab('all'); setTyped(tag); setQ(tag); showFeed(); };
  const clearSearch = () => { setTyped(''); setQ(''); };
  const post = { onUser: showProfile, onShop, go, onTag: searchTag };

  const empty = q
    ? { title: `No posts match “${q}”`, body: 'Check the spelling, or try a hashtag.', action: { label: 'Clear search', onClick: clearSearch } }
    : tab === 'following'
      ? { title: 'You are not following anyone yet', body: 'Follow people from their profile or the ⋯ menu on a post, and their posts will show up here.', action: { label: 'See everyone', onClick: () => setTab('all') } }
      : tab === 'friends'
        ? { title: 'Nothing from your friends yet', body: 'Posts from people on your friends list show up here.', action: { label: 'See everyone', onClick: () => setTab('all') } }
        : { title: 'No posts yet', body: 'Share a picture or a thought and it shows up here for everyone.', action: { label: 'Write a post', onClick: focusComposer } };

  const feed = route.kind === 'feed';
  const title = route.kind === 'profile' ? 'Profile' : route.kind === 'post' ? 'Post' : 'Posts';
  const left = feed ? onBack : showFeed;
  return (
    <section className="chat posts">
      <header className={'chat-head' + (feed ? ' pst-bar' : '')}>
        {feed ? (
          <>
            {onBack && <button className="icon-btn" title="Return to Aduna" aria-label="Return to Aduna" onClick={onBack}><Icon name="back" size={22} /></button>}
            <h3>Posts</h3>
            <span className="pst-grow" />
            <div className="pst-searchbox">
              <Icon name="search" size={16} className="pst-search-ic" />
              <input type="search" className="pst-search" value={typed} maxLength={60} placeholder="Search posts" aria-label="Search posts" onChange={(e) => setTyped(e.target.value)} />
            </div>
            <span className="pst-hdr-extra">
              {onAnalytics && <button type="button" className="icon-btn" title="Analytics" aria-label="Analytics" onClick={onAnalytics}><Icon name="trend" size={20} /></button>}
              <button type="button" className="pst-me-btn" title="Your posts" aria-label="Your posts" onClick={() => showProfile(me.id)}><Avatar user={me} size={28} /></button>
            </span>
          </>
        ) : (
          <>
            {left && <button className="icon-btn back-btn" title="Back" aria-label="Back to posts" onClick={left}><Icon name="back" size={22} /></button>}
            <span className="hash"><Icon name="camera" size={20} /></span>
            <h3>{title}</h3>
          </>
        )}
      </header>
      {feed && (
        <div className="pst-tabbar">
          <div className="pst-tabs" role="tablist" aria-label="Whose posts">
            {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="pst-tab" onClick={() => setTab(id)}>{label}</button>)}
          </div>
        </div>
      )}
      <div className="pst-body">
        <div className={'pst-layout' + (feed ? ' has-side' : '')}>
          <div className="pst-col">
            {feed && !q && <Composer me={me} servers={servers} onPosted={setAdded} />}
            {feed && q && <div className="pst-result"><span>Results for “{q}”</span><button type="button" className="pst-link" onClick={clearSearch}>Clear</button></div>}
            {feed && <Feed query={'scope=' + tab + (q ? '&q=' + encodeURIComponent(q) : '')} empty={empty} added={added} post={post} />}
            {route.kind === 'post' && <PostPage key={route.id} id={route.id} post={post} onGone={showFeed} />}
            {route.kind === 'profile' && <Profile key={route.id} id={route.id} me={me} servers={servers} post={post} onFullProfile={onUser} onPerson={showProfile} />}
          </div>
          {feed && <SideCard key={added ? added.id : 'side'} me={me} onProfile={() => showProfile(me.id)} onAnalytics={onAnalytics} />}
        </div>
      </div>
    </section>
  );
}
