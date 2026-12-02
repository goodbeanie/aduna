import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Banner, Icon, Modal } from './ui.jsx';
import { requireClean } from './nsfw.js';
import { toast } from './Dialogs.jsx';
import PostCard from './PostCard.jsx';
import { MAX_PICS } from './PostPics.jsx';
import SongPicker from './SongPicker.jsx';
import TrackSection, { PREVIEW_SECS } from './TrackSection.jsx';
import { FollowButton, PeopleModal, StatsRow, useProfile, withFollow } from './ProfileStats.jsx';
import { nameOf } from './postfmt.js';
import { useUserTheme, themePageStyle } from './profilethemes.js';
import './posts.css';
import './reels.css';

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
// Scrolling the feed: the address is the link to the post that is on screen.
const followPost = (id) => setAddress('/posts/' + id);

async function uploadPicture(file) {
  await requireClean(file);
  const res = await fetch('/api/posts/image', { method: 'PUT', headers: { 'Content-Type': file.type, 'X-Aduna-Safety': '1' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.image;
}

function Composer({ me, servers, onPosted, autoFocus = false }) {
  const [text, setText] = useState('');
  const [items, setItems] = useState([]); // the pictures, in the order they will show: { key, file, preview, pic } (pic: uploaded already, waiting for the post)
  const [attach, setAttach] = useState(null);
  const [picker, setPicker] = useState(false);
  const [shop, setShop] = useState(null);
  const [song, setSong] = useState(null); // a song picked from Apple's search: { tid, title, artist, art, preview } (the server looks it up again from the tid)
  const [songSearch, setSongSearch] = useState(false); // the song search box is open
  const [section, setSection] = useState({ start: 0, end: PREVIEW_SECS }); // the part of the 30 second preview that plays (all of it unless they pick)
  const [sectionOpen, setSectionOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [err, setErr] = useState('');
  const input = useRef(null);
  const area = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => { for (const i of itemsRef.current) URL.revokeObjectURL(i.preview); }, []);
  useEffect(() => { // the box grows with what is typed
    const t = area.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 280) + 'px';
  }, [text]);

  const keySeq = useRef(0);
  function choose(e) { // up to MAX_PICS pictures in all; picking again adds to the ones already there
    const chosen = Array.from(e.target.files || []);
    e.target.value = '';
    if (!chosen.length) return;
    const room = MAX_PICS - items.length;
    const bad = chosen.find((f) => !TYPES.includes(f.type));
    if (bad) return setErr(chosen.length > 1 ? 'Every picture has to be a PNG, JPEG or WebP' : 'Choose a PNG, JPEG or WebP picture');
    const big = chosen.find((f) => f.size > MAX_BYTES);
    if (big) return setErr(chosen.length > 1 ? `One of those pictures is too big (max ${MAX_BYTES / 1024 / 1024} MB each)` : `That picture is too big (max ${MAX_BYTES / 1024 / 1024} MB)`);
    const take = chosen.slice(0, Math.max(0, room));
    setErr(chosen.length > room ? `A post can have up to ${MAX_PICS} pictures` + (take.length ? `, so only the first ${take.length} ${take.length === 1 ? 'was' : 'were'} added` : '') : '');
    if (take.length) setItems((l) => [...l, ...take.map((f) => ({ key: ++keySeq.current, file: f, preview: URL.createObjectURL(f), pic: null }))]);
  }
  function drop(item) { // takes one picture out (and deletes it from the server if it was already uploaded)
    if (item.pic) api(`/posts/image/${item.pic.id}`, { method: 'DELETE' }).catch(() => {});
    URL.revokeObjectURL(item.preview);
    setItems((l) => l.filter((x) => x.key !== item.key));
    setErr('');
  }
  function move(item, by) {
    setItems((l) => {
      const i = l.findIndex((x) => x.key === item.key), j = i + by;
      if (i < 0 || j < 0 || j >= l.length) return l;
      const out = l.slice();
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  }
  async function openPicker() {
    setPicker(!picker);
    if (!shop) api('/credits').then((r) => setShop(r.shop || [])).catch(() => setShop([]));
  }
  function pickSong(track) { // a searched song plays its whole 30 second preview until they pick a part
    setSong(track); setSongSearch(false); setSectionOpen(false); setSection({ start: 0, end: PREVIEW_SECS }); setErr('');
  }
  function removeSong() { setSong(null); setSongSearch(false); setSectionOpen(false); }
  const sectionWhole = section.start <= 0.05 && section.end >= PREVIEW_SECS - 0.05;
  async function submit() {
    setBusy(true); setErr('');
    try {
      // one picture at a time; each stays uploaded (and is kept on the list) if a later one fails, so trying again only sends what is missing
      let list = items;
      for (let i = 0; i < list.length; i++) {
        if (list[i].pic) continue;
        setProgress(list.length > 1 ? `Uploading ${i + 1} of ${list.length}…` : '');
        const pic = await uploadPicture(list[i].file);
        list = list.map((x) => (x.key === list[i].key ? { ...x, pic } : x));
        setItems(list);
      }
      setProgress('');
      const r = await api('/posts', { method: 'POST', body: { text, images: list.map((x) => x.pic.id), attach: attach ? { kind: attach.kind, id: attach.id } : null, song: song ? { tid: song.tid, start: section.start, end: section.end } : null } });
      for (const x of list) URL.revokeObjectURL(x.preview);
      setText(''); setItems([]); setAttach(null); setPicker(false); setSong(null); setSongSearch(false); setSectionOpen(false);
      onPosted(r.post);
    } catch (e) { setErr(e.message); }
    setProgress('');
    setBusy(false);
  }
  const ready = (text.trim() || items.length > 0 || !!song) && !busy;
  const nearLimit = text.length > MAX_TEXT * 0.8;
  return (
    <div className="pst-composer">
      <Avatar user={me} size={40} />
      <div className="pst-composer-main">
        <textarea ref={area} rows={1} autoFocus={autoFocus} maxLength={MAX_TEXT} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="What’s on your mind? Use #tags and @names." aria-label="Write a post" />
        {items.length > 0 && (
          <div className="pst-thumbs" role="list" aria-label="Pictures in this post">
            {items.map((it, k) => (
              <div key={it.key} className="pst-thumb" role="listitem">
                <img src={it.preview} alt={`Picture ${k + 1}`} draggable="false" />
                <button type="button" className="icon-btn pst-thumb-x" title="Remove picture" aria-label={`Remove picture ${k + 1}`} disabled={busy} onClick={() => drop(it)}><Icon name="close" size={14} /></button>
                {items.length > 1 && (
                  <span className="pst-thumb-move">
                    <button type="button" title="Move earlier" aria-label={`Move picture ${k + 1} earlier`} disabled={busy || k === 0} onClick={() => move(it, -1)}><Icon name="back" size={14} /></button>
                    <span className="pst-thumb-n" aria-hidden="true">{k + 1}</span>
                    <button type="button" className="flip-x" title="Move later" aria-label={`Move picture ${k + 1} later`} disabled={busy || k === items.length - 1} onClick={() => move(it, 1)}><Icon name="back" size={14} /></button>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        {attach && <div className="pst-chip"><Icon name={attach.kind === 'server' ? 'users' : 'bag'} size={14} /> {attach.label}<button className="icon-btn" title="Remove" aria-label="Remove attachment" onClick={() => setAttach(null)}><Icon name="close" size={13} /></button></div>}
        {song && (
          <div className="pst-song-edit">
            <div className="song-edit">
              <span className="sp-cover">{song.art ? <img src={song.art} alt="" draggable={false} /> : <Icon name="music" size={18} />}</span>
              <span className="sp-meta"><b>{song.title}</b><span>{song.artist}{sectionWhole ? ' · 30 second preview' : ` · plays ${section.start.toFixed(1)}s to ${section.end.toFixed(1)}s`}</span></span>
              <button type="button" className="btn" disabled={busy} aria-expanded={sectionOpen} onClick={() => setSectionOpen(!sectionOpen)}>Pick part</button>
              <button type="button" className="btn" disabled={busy} onClick={() => setSongSearch(true)}>Change</button>
              <button type="button" className="btn ghost" disabled={busy} onClick={removeSong}>Remove</button>
            </div>
            {sectionOpen && <TrackSection url={song.preview} start={section.start} end={section.end} where="your post" onChange={setSection} />}
          </div>
        )}
        {songSearch && <SongPicker onPick={pickSong} onClose={() => setSongSearch(false)} />}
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
          <input ref={input} type="file" accept={TYPES.join(',')} multiple hidden onChange={choose} />
          <button type="button" className="pst-tool" disabled={busy || items.length >= MAX_PICS} title={items.length >= MAX_PICS ? `Up to ${MAX_PICS} pictures` : 'Add pictures'} onClick={() => input.current.click()}><Icon name="camera" size={18} /> {items.length ? `Pictures ${items.length}/${MAX_PICS}` : 'Picture'}</button>
          <button type="button" className="pst-tool" disabled={busy} onClick={openPicker} aria-expanded={picker}><Icon name="link" size={18} /> Attach</button>
          <button type="button" className="pst-tool" disabled={busy} onClick={() => setSongSearch(!songSearch)} aria-expanded={songSearch} title="Add a song (30 second preview)"><Icon name="music" size={18} /> {song ? 'Song 1/1' : 'Music'}</button>
          <span className="pst-grow" />
          {nearLimit && <span className="pst-count" aria-live="polite">{MAX_TEXT - text.length} left</span>}
          <button type="button" className="btn primary" disabled={!ready} onClick={submit}>{busy ? (progress || 'Posting…') : 'Post'}</button>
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
// Reels only: `focusId` opens the feed on that post (a shared link; the page remounts this for another one), and onActive(id) says which post is on screen.
function Feed({ query, empty, added, post, reels = false, focusId = null, onActive }) {
  const [posts, setPosts] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  const loading = useRef(false);
  const scroller = useRef(null);
  const endRef = useRef(null);
  const focus = useRef(focusId); // used by the first load only, so changing the tab afterwards starts at the top again
  const jumpTo = useRef(null);

  useEffect(() => {
    const my = ++seq.current;
    setState('loading'); setPosts([]); setNext(null);
    const want = focus.current;
    focus.current = null;
    const one = want ? api('/posts/' + encodeURIComponent(want)).then((r) => r.post).catch(() => null) : Promise.resolve(null);
    Promise.all([api('/posts?' + query), one])
      .then(([r, linked]) => {
        if (my !== seq.current) return;
        let list = r.posts;
        if (linked) { if (!list.some((x) => x.id === linked.id)) list = [linked, ...list]; jumpTo.current = linked.id; }
        setPosts(list); setNext(r.next); setState('ready');
      })
      .catch((e) => { if (my !== seq.current) return; setErr(e.message); setState('error'); });
  }, [query]);

  useEffect(() => { // a linked post that is further down the first page: scroll to it
    const id = jumpTo.current;
    if (!id || state !== 'ready' || !scroller.current) return;
    jumpTo.current = null;
    const i = posts.findIndex((x) => x.id === id);
    const el = scroller.current.children[i];
    if (el && i > 0) scroller.current.scrollTo({ top: el.offsetTop });
  }, [state, posts]);

  useEffect(() => { // the post that is mostly on screen (the address bar follows it)
    if (!reels || !onActive || !scroller.current || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && e.target.dataset.post) onActive(e.target.dataset.post);
    }, { root: scroller.current, threshold: 0.6 });
    for (const el of scroller.current.children) if (el.dataset.post) io.observe(el);
    return () => io.disconnect();
  }, [reels, posts, onActive]);

  useEffect(() => { // a post you just made goes on top, and the reels view jumps up to it
    if (!added) return;
    setPosts((l) => (l.some((x) => x.id === added.id) ? l : [added, ...l]));
    if (scroller.current) scroller.current.scrollTo({ top: 0 });
  }, [added]);
  useEffect(() => { // in the reels view the up and down keys step from one post to the next
    if (!reels) return undefined;
    const key = (e) => {
      const el = scroller.current;
      if (!el || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable], [role=dialog], [role=menu]')) return;
      if (document.querySelector('.overlay')) return;
      e.preventDefault();
      el.scrollBy({ top: (e.key === 'ArrowDown' ? 1 : -1) * el.clientHeight, behavior: 'smooth' });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [reels]);

  async function loadMore() {
    if (loading.current) return;
    loading.current = true;
    const my = seq.current;
    setMore(true);
    try { const r = await api(`/posts?${query}&before=${encodeURIComponent(next)}`); if (my === seq.current) { setPosts((p) => { const have = new Set(p.map((x) => x.id)); return [...p, ...r.posts.filter((x) => !have.has(x.id))]; }); setNext(r.next); } }
    catch (e) { toast(e.message, 'error'); }
    loading.current = false;
    setMore(false);
  }
  useEffect(() => { // in the reels view the next page loads before the end is reached
    if (!reels || !next || !endRef.current || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) loadMore(); }, { root: scroller.current, rootMargin: '200% 0px' });
    io.observe(endRef.current);
    return () => io.disconnect();
  }, [reels, next, posts.length]);
  const replace = (p) => setPosts((l) => l.map((x) => (x.id === p.id ? p : x)));
  const setFollowing = (id, following) => setPosts((l) => l.map((x) => (x.author && x.author.id === id ? { ...x, following } : x)));
  const emptyProps = typeof empty === 'string' ? { title: empty } : empty;
  const card = (p) => <PostCard key={p.id} post={p} reel={reels} onChange={replace} onRemoved={(id) => setPosts((l) => l.filter((x) => x.id !== id))} onFollow={setFollowing} {...post} />;

  return (
    <>
      {state === 'loading' && (reels ? <div className="rl-state" role="status" aria-label="Loading posts"><span className="rl-spin" /></div> : <Skeleton />)}
      {state === 'error' && <div className="error">{err}</div>}
      {state === 'ready' && posts.length === 0 && <Empty {...emptyProps} />}
      {posts.length > 0 && reels && (
        <div className="rl-scroll" ref={scroller}>
          {posts.map(card)}
          <div className="rl-end" ref={endRef}>
            {next ? <button className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button> : <span className="muted">You are all caught up</span>}
          </div>
        </div>
      )}
      {posts.length > 0 && !reels && <div className="pst-list">{posts.map(card)}</div>}
      {!reels && state === 'ready' && next && <div className="pst-more"><button className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button></div>}
    </>
  );
}

// A person's page: banner, picture, the numbers, Follow, and their posts.
function Profile({ id, me, servers, post, onFullProfile, onPerson, onBack }) {
  const { data, setData, error } = useProfile(id);
  const theme = useUserTheme(data && data.user);
  const [people, setPeople] = useState(null); // 'followers' | 'following'
  const [added, setAdded] = useState(null);
  // the whole page, header included, wears the person's profile theme; the name sits in the middle of the top bar, the way back to the feed in the bottom one
  const page = (body) => (
    <section className={'chat posts pf-page' + (theme ? ' pf-themed' + (theme.animated ? ' pt-anim' : '') : '')} style={theme ? themePageStyle(theme) : undefined}>
      <header className="chat-head">
        <h3>{data ? nameOf(data.user) : ''}</h3>
      </header>
      <div className="pst-body"><div className="pst-layout"><div className="pst-col">{body}</div></div></div>
      <nav className="pf-bottom" aria-label="Profile menu">
        <div className="pf-bottom-in">
          <button type="button" className="icon-btn" title="Back to posts" aria-label="Back to posts" onClick={onBack}><Icon name="back" size={24} /></button>
        </div>
      </nav>
    </section>
  );
  if (error) return page(<div className="pst-gone"><p className="muted">{error}</p></div>);
  if (!data) return page(<Skeleton />);
  const u = data.user;
  const self = u.id === me.id;
  const afterPost = (p) => { setAdded(p); setData((d) => (d ? { ...d, stats: { ...d.stats, posts: d.stats.posts + 1 } } : d)); };
  return page(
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

const TABS = [['all', 'Everyone'], ['foryou', 'For you'], ['following', 'Following']]; // Everyone is newest first, no algorithm; For you is ranked for the person

// The Posts page. `start` opens it on one post ({ postId }, in the feed, scrolled to that post) or one person ({ profileId }); otherwise it shows the feed.
// onUser(id) opens the full profile card, onShop() the shop. home is the address of the feed: '/posts' when this is its own page, '/app' inside the app.
export default function Posts({ onBack, servers, me, onUser, onShop, onAnalytics, start, home = '/app' }) {
  const own = home === '/posts';
  const [route, setRoute] = useState(() => (start?.profileId ? { kind: 'profile', id: start.profileId } : { kind: 'feed', focus: start?.postId || null }));
  const [tab, setTab] = useState('foryou');
  const [added, setAdded] = useState(null);
  const [composing, setComposing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  useEffect(() => () => { if (!own && postIdFromPath(location.pathname)) setAddress('/app'); }, [own]);

  const showFeed = () => { setRoute({ kind: 'feed', focus: null }); setAddress(home); };
  const showPost = (id) => { setTab('foryou'); setTyped(''); setQ(''); setSearching(false); setRoute({ kind: 'feed', focus: id }); setAddress('/posts/' + id); };
  const showProfile = (id) => {
    setRoute({ kind: 'profile', id });
    if (own) setAddress('/posts/u/' + encodeURIComponent(id));
    else if (postIdFromPath(location.pathname)) setAddress('/app');
  };
  const go = (href) => { const id = postIdFromPath(href); if (id) showPost(id); };
  const searchTag = (tag) => { setTab('all'); setTyped(tag); setQ(tag); setSearching(true); showFeed(); };
  const clearSearch = () => { setTyped(''); setQ(''); };
  const closeSearch = () => { setSearching(false); clearSearch(); };
  const post = { onUser: showProfile, onShop, go, onTag: searchTag };

  const empty = q
    ? { title: `No posts match “${q}”`, body: 'Check the spelling, or try a hashtag.', action: { label: 'Clear search', onClick: closeSearch } }
    : tab === 'following'
      ? { title: 'You are not following anyone yet', body: 'Follow people from their profile or the ⋯ menu on a post, and their posts will show up here.', action: { label: 'See everyone', onClick: () => setTab('all') } }
      : tab === 'friends'
        ? { title: 'Nothing from your friends yet', body: 'Posts from people on your friends list show up here.', action: { label: 'See everyone', onClick: () => setTab('all') } }
        : { title: 'No posts yet', body: 'Share a picture or a thought and it shows up here for everyone.', action: { label: 'Write a post', onClick: () => setComposing(true) } };

  const feed = route.kind === 'feed';

  if (feed) { // the feed is reels: a full-screen picture, a glass bar on top (who) and one at the bottom (where to go)
    return (
      <section className="chat posts reels">
        <div className="rl-body">
          <Feed key={route.focus || 'feed'} reels query={'scope=' + tab + (q ? '&q=' + encodeURIComponent(q) : '')} empty={empty} added={added} post={post} focusId={route.focus} onActive={followPost} />
        </div>
        <header className="rl-top">
          <div className="rl-tabs" role="tablist" aria-label="Whose posts">
            {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="rl-tab" onClick={() => setTab(id)}>{label}</button>)}
          </div>
        </header>
        {searching && (
          <div className="rl-search" role="search">
            <Icon name="search" size={18} />
            <input type="search" className="rl-search-input" autoFocus value={typed} maxLength={60} placeholder="Search posts" aria-label="Search posts" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); } }} />
            <button type="button" className="rl-ico" title="Close search" aria-label="Close search" onClick={closeSearch}><Icon name="close" size={18} /></button>
          </div>
        )}
        <nav className="rl-bottom" aria-label="Posts menu">
          <div className="rl-bottom-in">
            {onBack && <button type="button" className="rl-ico" title="Return to Aduna" aria-label="Return to Aduna" onClick={onBack}><Icon name="back" size={24} /></button>}
            <button type="button" className="rl-ico" title="Search" aria-label="Search posts" aria-pressed={searching} onClick={() => (searching ? closeSearch() : setSearching(true))}><Icon name="search" size={24} /></button>
            <button type="button" className="rl-ico rl-new" title="New post" aria-label="New post" onClick={() => setComposing(true)}><Icon name="plus" size={22} /></button>
            {onAnalytics && <button type="button" className="rl-ico" title="Analytics" aria-label="Analytics" onClick={onAnalytics}><Icon name="trend" size={24} /></button>}
            <button type="button" className="rl-ico rl-me" title="My profile" aria-label="My profile" onClick={() => showProfile(me.id)}><Avatar user={me} size={28} /></button>
          </div>
        </nav>
        {composing && (
          <Modal title="New post" onClose={() => setComposing(false)}>
            <Composer me={me} servers={servers} autoFocus onPosted={(p) => { setAdded(p); setComposing(false); }} />
          </Modal>
        )}
      </section>
    );
  }

  // a person's page wears their profile theme, header included, so it brings its own frame
  return <Profile key={route.id} id={route.id} me={me} servers={servers} post={post} onFullProfile={onUser} onPerson={showProfile} onBack={showFeed} />;
}
