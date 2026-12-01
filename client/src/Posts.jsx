import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Banner, Icon, Modal } from './ui.jsx';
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

function Composer({ servers, onPosted }) {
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
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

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
  return (
    <div className="pst-composer">
      <textarea rows={3} maxLength={MAX_TEXT} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Share something. Add #hashtags or tag people with @username" aria-label="Write a post" />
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
        <button className="btn" disabled={busy} onClick={() => input.current.click()}><Icon name="camera" size={16} className="inline-icon" /> Picture</button>
        <button className="btn" disabled={busy} onClick={openPicker} aria-expanded={picker}><Icon name="link" size={16} className="inline-icon" /> Attach</button>
        <span className="grow" />
        <span className="muted small">{text.length}/{MAX_TEXT}</span>
        <button className="btn primary" disabled={!ready} onClick={submit}>{busy ? 'Posting…' : 'Post'}</button>
      </div>
    </div>
  );
}

// A list of posts, newest first, fetched `query` at a time. `added` is a post the composer just made (it goes on top without a reload).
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

  return (
    <>
      {state === 'loading' && <p className="muted pst-note">Loading…</p>}
      {state === 'error' && <div className="error">{err}</div>}
      {state === 'ready' && posts.length === 0 && <p className="muted pst-note">{empty}</p>}
      {posts.map((p) => <PostCard key={p.id} post={p} onChange={replace} onRemoved={(id) => setPosts((l) => l.filter((x) => x.id !== id))} onFollow={setFollowing} {...post} />)}
      {state === 'ready' && next && <div className="pst-more"><button className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button></div>}
    </>
  );
}

const EMPTY = {
  all: 'No posts yet. Be the first.',
  following: 'Follow people from their profile or the menu on a post and their posts show up here.',
  friends: 'Nothing from your friends yet.',
};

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
  if (!post) return <p className="muted pst-note">Loading…</p>;
  return <PostCard post={post} startOpen onChange={setPost} onRemoved={onGone} onFollow={(_, following) => setPost((p) => ({ ...p, following }))} {...handlers} />;
}

// A person's page: banner, picture, the numbers, Follow, and their posts.
function Profile({ id, me, servers, post, onFullProfile, onPerson }) {
  const { data, setData, error } = useProfile(id);
  const [people, setPeople] = useState(null); // 'followers' | 'following'
  const [added, setAdded] = useState(null);
  if (error) return <div className="pst-gone"><p className="muted">{error}</p></div>;
  if (!data) return <p className="muted pst-note">Loading…</p>;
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
      {self && <Composer servers={servers} onPosted={afterPost} />}
      <Feed query={'scope=user&user=' + encodeURIComponent(u.id)} empty={self ? 'You have not posted yet.' : 'Nothing posted yet.'} added={added} post={post} />
      {people && <PeopleModal userId={u.id} kind={people} meId={me.id} onClose={() => setPeople(null)} onUser={onPerson} />}
    </>
  );
}

// The Posts page. `start` opens it on one post ({ postId }) or one person ({ profileId }); otherwise it shows the feed.
// onUser(id) opens the full profile card, onShop() the shop. home is the address of the feed: '/posts' when this is its own page, '/app' inside the app.
export default function Posts({ onBack, servers, me, onUser, onShop, onAnalytics, start, home = '/app' }) {
  const own = home === '/posts';
  const [route, setRoute] = useState(() => (start?.postId ? { kind: 'post', id: start.postId } : start?.profileId ? { kind: 'profile', id: start.profileId } : { kind: 'feed' }));
  const [tab, setTab] = useState('all');
  const [added, setAdded] = useState(null);
  const [composing, setComposing] = useState(false);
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
  const post = { onUser: showProfile, onShop, go, onTag: searchTag };

  const title = route.kind === 'profile' ? 'Profile' : route.kind === 'post' ? 'Post' : 'Posts';
  const left = route.kind === 'feed' ? onBack : showFeed;
  return (
    <section className="chat posts">
      <header className={'chat-head' + (route.kind === 'feed' ? ' pst-bar' : '')}>
        {route.kind === 'feed' ? (
          <>
            <span />
            <div className="pst-nav" role="tablist">
              {[['following', 'Following'], ['all', 'Everyone']].map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={'explore-tab' + (tab === id ? ' on' : '')} onClick={() => setTab(id)}>{label}</button>
              ))}
              <div className="pst-searchbox">
                <Icon name="search" size={16} className="pst-search-ic" />
                <input type="search" className="pst-search" value={typed} maxLength={60} placeholder="Search" aria-label="Search posts" onChange={(e) => setTyped(e.target.value)} />
              </div>
              <button role="tab" aria-selected={tab === 'friends'} className={'explore-tab' + (tab === 'friends' ? ' on' : '')} onClick={() => setTab('friends')}>Friends</button>
              <button type="button" className="explore-tab" title="My profile" aria-label="My profile" onClick={() => showProfile(me.id)}>Profile</button>
            </div>
          </>
        ) : (
          <>
            {left && <button className="icon-btn back-btn" title="Back" aria-label="Back to posts" onClick={left}><Icon name="back" size={22} /></button>}
            <span className="hash"><Icon name="camera" size={20} /></span>
            <h3>{title}</h3>
          </>
        )}
      </header>
      <div className="pst-body">
        <div className="pst-col">
          {route.kind === 'feed' && <Feed query={'scope=' + tab + (q ? '&q=' + encodeURIComponent(q) : '')} empty={q ? 'No posts match your search.' : EMPTY[tab]} added={added} post={post} />}
          {route.kind === 'post' && <PostPage key={route.id} id={route.id} post={post} onGone={showFeed} />}
          {route.kind === 'profile' && <Profile key={route.id} id={route.id} me={me} servers={servers} post={post} onFullProfile={onUser} onPerson={showProfile} />}
        </div>
      </div>
      <nav className="pst-dock" aria-label="Posts">
        {onAnalytics && <button type="button" className="icon-btn pst-dock-btn" title="Analytics" aria-label="Analytics" onClick={onAnalytics}><Icon name="trend" size={22} /></button>}
        <button type="button" className="btn primary pst-dock-btn" title="Create post" aria-label="Create post" onClick={() => setComposing(true)}><Icon name="plus" size={24} /></button>
        {onBack && <button type="button" className="icon-btn pst-dock-btn" title="Return to Aduna" aria-label="Return to Aduna" onClick={onBack}><Icon name="back" size={22} /></button>}
      </nav>
      {composing && (
        <Modal title="Create post" onClose={() => setComposing(false)}>
          <Composer servers={servers} onPosted={(p) => { setComposing(false); setAdded(p); if (route.kind !== 'feed') showFeed(); }} />
        </Modal>
      )}
    </section>
  );
}
