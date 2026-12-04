import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Banner, BetaTag, Icon } from './ui.jsx';
import { toast } from './Dialogs.jsx';
import PostCard from './PostCard.jsx';
import PostCompose from './PostCompose.jsx';
import UploadBar from './UploadBar.jsx';
import { startPost, uploading } from './postupload.js';
import { FollowButton, PeopleModal, StatsRow, useProfile, withFollow } from './ProfileStats.jsx';
import { nameOf } from './postfmt.js';
import { useUserTheme } from './profilethemes.js';
import './posts.css';
import './reels.css';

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

  // Scrolls, for the yearly recap: each time a different post becomes the one on screen in the reels view (the post you land on first is not one).
  // They are added up here and one total is sent every half minute, when the tab is hidden and when the feed closes. Nothing about which posts they were.
  const scrolled = useRef({ last: null, pending: 0 });
  useEffect(() => {
    if (!reels || !scroller.current || typeof IntersectionObserver === 'undefined') return undefined;
    const st = scrolled.current;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = e.isIntersecting ? e.target.dataset.post : null;
        if (!id || id === st.last) continue;
        if (st.last !== null) st.pending++;
        st.last = id;
      }
    }, { root: scroller.current, threshold: 0.6 });
    for (const el of scroller.current.children) if (el.dataset.post) io.observe(el);
    return () => io.disconnect();
  }, [reels, posts]);
  useEffect(() => {
    if (!reels) return undefined;
    const st = scrolled.current;
    const flush = () => {
      const n = st.pending;
      if (n < 1) return;
      st.pending = 0;
      api('/posts/scrolls', { method: 'POST', body: { n } }).catch(() => { st.pending += n; }); // kept for the next time if it did not get through
    };
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    const timer = setInterval(flush, 30000);
    document.addEventListener('visibilitychange', hide);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', hide); flush(); };
  }, [reels]);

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
function Profile({ id, me, post, onFullProfile, onPerson, onBack, onCompose }) {
  const { data, setData, error } = useProfile(id);
  const theme = useUserTheme(data && data.user);
  const [people, setPeople] = useState(null); // 'followers' | 'following'
  // black glass like the rest of Posts; the person's profile theme only tints the glow behind it. The name sits in the middle of the top bar, the way back to the feed in the bottom one
  const glow = theme ? { '--pgl-a': theme.colors[0], '--pgl-b': theme.colors[theme.colors.length - 1] } : undefined;
  const page = (body) => (
    <section className="chat posts pgl pf-page" style={glow}>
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
  return page(
    <>
      <section className="pf-head">
        <Banner user={u} />
        <div className="pf-top">
          <div className="pf-avatar"><Avatar user={u} size={88} play /></div>
          <div className="pf-actions">
            {self && <button type="button" className="btn primary" onClick={onCompose}>New post</button>}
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
      <Feed query={'scope=user&user=' + encodeURIComponent(u.id)} empty={self ? { title: 'You have not posted yet', body: 'Posts you write show up here, newest first.' } : { title: 'Nothing posted yet' }} post={post} />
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
  const openCompose = () => {
    if (uploading()) { toast('Your last post is still going up. Wait for it to finish.', 'error'); return; }
    setRoute({ kind: 'compose' });
  };
  const sendPost = (job) => { // the post goes up in the background and the feed shows the bar
    if (!startPost(job, (p) => setAdded(p))) return false;
    showFeed();
    return true;
  };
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
        : { title: 'No posts yet', body: 'Share a picture or a thought and it shows up here for everyone.', action: { label: 'Write a post', onClick: openCompose } };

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
          <BetaTag />
        </header>
        <UploadBar done={(p) => setAdded(p)} />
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
            <button type="button" className="rl-ico rl-new" title="New post" aria-label="New post" onClick={openCompose}><Icon name="plus" size={22} /></button>
            {onAnalytics && <button type="button" className="rl-ico" title="Analytics" aria-label="Analytics" onClick={onAnalytics}><Icon name="trend" size={24} /></button>}
            <button type="button" className="rl-ico rl-me" title="My profile" aria-label="My profile" onClick={() => showProfile(me.id)}><Avatar user={me} size={28} /></button>
          </div>
        </nav>
      </section>
    );
  }

  if (route.kind === 'compose') return <PostCompose me={me} servers={servers} onBack={showFeed} onPost={sendPost} />;

  // a person's page wears their profile theme, header included, so it brings its own frame
  return <Profile key={route.id} id={route.id} me={me} post={post} onFullProfile={onUser} onPerson={showProfile} onBack={showFeed} onCompose={openCompose} />;
}
