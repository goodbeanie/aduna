import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';
import { imageUrl } from './image.js';
import { requireClean } from './nsfw.js';
import { InviteBox } from './Invite.jsx';
import ReportModal from './ReportModal.jsx';
import { askConfirm, toast } from './Dialogs.jsx';
import './posts.css';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024; // LIMITS.imageBytes in server/posts.js
const MAX_TEXT = 2000, MAX_COMMENT = 500;

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  if (s < 7 * 86400) return Math.floor(s / 86400) + ' d ago';
  return new Date(ms).toLocaleDateString();
}
const nameOf = (u) => (u ? u.displayName || u.username : 'Deleted user');

async function uploadPicture(file) {
  await requireClean(file);
  const res = await fetch('/api/posts/image', { method: 'PUT', headers: { 'Content-Type': file.type, 'X-Aduna-Safety': '1' }, body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.image;
}

function Attachment({ a, onShop }) {
  if (a.kind === 'server') {
    if (a.unavailable || !a.code) return <div className="pst-attach pst-dead"><b>{a.name || 'A server'}</b> <span className="muted small">is not open to join right now</span></div>;
    return <InviteBox compact label="Server" info={{ serverId: a.id, name: a.name, iconImage: a.iconImage, bannerImage: a.bannerImage, theme: a.theme, memberCount: a.members, code: a.code, tags: [] }} />;
  }
  if (a.unavailable && !a.name) return <div className="pst-attach pst-dead"><span className="muted small">That item is not in the shop anymore</span></div>;
  return (
    <div className={'pst-attach pst-item' + (a.unavailable ? ' pst-dead' : '')}>
      <span className="pst-item-art" style={{ background: a.color }}>{a.image ? <img src={imageUrl(a.image)} alt="" /> : a.emoji}</span>
      <span className="pst-item-main"><b>{a.name}</b><span className="muted small">{a.unavailable ? 'Not in the shop right now' : `${a.price.toLocaleString()} credits`}</span></span>
      {!a.unavailable && <button className="btn small-btn" onClick={onShop}>See in shop</button>}
    </div>
  );
}

function Comments({ post, onCount }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api(`/posts/${post.id}/comments`).then((r) => { if (live) setList(r.comments); }).catch((e) => { if (live) { setList([]); setErr(e.message); } });
    return () => { live = false; };
  }, [post.id]);
  async function send(e) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api(`/posts/${post.id}/comments`, { method: 'POST', body: { text } });
      setList((l) => [...(l || []), r.comment]); setText(''); onCount(r.comments);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  }
  async function remove(c) {
    try { const r = await api(`/posts/${post.id}/comments/${c.id}`, { method: 'DELETE' }); setList((l) => l.filter((x) => x.id !== c.id)); onCount(r.comments); }
    catch (x) { setErr(x.message); }
  }
  return (
    <div className="pst-comments">
      {list === null && <p className="muted small">Loading…</p>}
      {list && list.length === 0 && !err && <p className="muted small">No comments yet.</p>}
      {list && list.map((c) => (
        <div key={c.id} className="pst-comment">
          <Avatar user={c.user} size={26} />
          <div className="pst-comment-main">
            <span><b>{nameOf(c.user)}</b> <span className="muted small">{ago(c.at)}</span></span>
            <p>{c.text}</p>
          </div>
          {(c.mine || post.mine) && <button className="icon-btn" title="Remove comment" aria-label="Remove comment" onClick={() => remove(c)}><Icon name="trash" size={15} /></button>}
        </div>
      ))}
      <form className="pst-comment-form" onSubmit={send}>
        <input value={text} maxLength={MAX_COMMENT} onChange={(e) => setText(e.target.value)} placeholder="Write a comment" aria-label="Write a comment" disabled={busy} />
        <button className="btn primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      {err && <div className="error">{err}</div>}
    </div>
  );
}

function PostCard({ post, onChange, onRemoved, onUser, onShop }) {
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  async function like() {
    if (busy) return;
    setBusy(true);
    try { const r = await api(`/posts/${post.id}/like`, { method: 'POST' }); onChange({ ...post, liked: r.liked, likes: r.likes }); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function remove() {
    if (!(await askConfirm({ title: 'Delete post', body: 'Delete this post' + (post.image ? ' and its picture' : '') + '? This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/posts/${post.id}`, { method: 'DELETE' }); onRemoved(post.id); }
    catch (e) { toast(e.message, 'error'); }
  }
  return (
    <article className="pst-card">
      <header className="pst-head">
        <button className="pst-who" onClick={() => post.author && onUser(post.author.id)} disabled={!post.author}>
          <Avatar user={post.author || { id: 'gone', username: 'deleted', displayName: 'Deleted user', avatarColor: '#8c6b4f' }} size={38} />
          <span><b>{nameOf(post.author)}</b><span className="muted small">{ago(post.createdAt)}</span></span>
        </button>
        {post.mine
          ? <button className="icon-btn" title="Delete post" aria-label="Delete post" onClick={remove}><Icon name="trash" size={16} /></button>
          : <button className="icon-btn" title="Report post" aria-label="Report post" onClick={() => setReporting(true)}><Icon name="flag" size={16} /></button>}
      </header>
      {post.hidden && <div className="pst-hidden"><Icon name="alert" size={14} className="inline-icon" /> Other people reported this post, so only you can see it until a moderator looks at it.</div>}
      {post.text && <p className="pst-text">{post.text}</p>}
      {post.image && <img className="pst-pic" src={imageUrl(post.image)} width={post.width || undefined} height={post.height || undefined} style={post.width && post.height ? { aspectRatio: `${post.width} / ${post.height}` } : undefined} alt="" loading="lazy" />}
      {post.attach && <Attachment a={post.attach} onShop={onShop} />}
      <footer className="pst-foot">
        <button className={'pst-act' + (post.liked ? ' on' : '')} onClick={like} disabled={busy} aria-pressed={post.liked} title={post.liked ? 'Unlike' : 'Like'}><Icon name="heart" size={18} style={post.liked ? { fill: 'currentColor' } : undefined} /> {post.likes}</button>
        <button className={'pst-act' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open}><Icon name="message" size={18} /> {post.comments}</button>
      </footer>
      {open && <Comments post={post} onCount={(n) => onChange({ ...post, comments: n })} />}
      {reporting && <ReportModal kind="post" info={{ name: nameOf(post.author) }} path={`/posts/${post.id}/report`} onClose={() => setReporting(false)} />}
    </article>
  );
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
      <textarea rows={3} maxLength={MAX_TEXT} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Share something" aria-label="Write a post" />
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

// The Posts page: everybody's posts, or only your friends'. `servers` are the ones you are in (to attach one), onShop opens the shop.
// `only` ({ id, name }) shows one person's posts instead (from their profile), and onAll goes back to the full feed.
export default function Posts({ onBack, servers, onUser, onShop, only, onAll }) {
  const [tab, setTab] = useState('all');
  const [posts, setPosts] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  const query = only ? 'scope=user&user=' + encodeURIComponent(only.id) : 'scope=' + tab;

  useEffect(() => {
    const my = ++seq.current;
    setState('loading'); setPosts([]); setNext(null);
    api('/posts?' + query)
      .then((r) => { if (my !== seq.current) return; setPosts(r.posts); setNext(r.next); setState('ready'); })
      .catch((e) => { if (my !== seq.current) return; setErr(e.message); setState('error'); });
  }, [query]);

  async function loadMore() {
    const my = seq.current;
    setMore(true);
    try { const r = await api(`/posts?${query}&before=${encodeURIComponent(next)}`); if (my === seq.current) { setPosts((p) => [...p, ...r.posts]); setNext(r.next); } }
    catch (e) { toast(e.message, 'error'); }
    setMore(false);
  }
  const replace = (p) => setPosts((l) => l.map((x) => (x.id === p.id ? p : x)));

  return (
    <section className="chat posts">
      <header className="chat-head">
        {onBack && <button className="icon-btn back-btn" title="Back" aria-label="Back to list" onClick={onBack}><Icon name="back" size={22} /></button>}
        <span className="hash"><Icon name="camera" size={20} /></span>
        <h3>{only ? `Posts by ${only.name}` : 'Posts'}</h3>
        <div className="explore-tabs" role="tablist">
          {only
            ? <button className="explore-tab" onClick={onAll}>All posts</button>
            : [['all', 'Everyone'], ['friends', 'Friends']].map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={'explore-tab' + (tab === id ? ' on' : '')} onClick={() => setTab(id)}>{label}</button>)}
        </div>
      </header>
      <div className="pst-body">
        <div className="pst-col">
          {!only && <Composer servers={servers} onPosted={(p) => setPosts((l) => [p, ...l])} />}
          {state === 'loading' && <p className="muted pst-note">Loading…</p>}
          {state === 'error' && <div className="error">{err}</div>}
          {state === 'ready' && posts.length === 0 && <p className="muted pst-note">{only ? 'Nothing posted yet.' : tab === 'friends' ? 'Nothing from your friends yet.' : 'No posts yet. Be the first.'}</p>}
          {posts.map((p) => <PostCard key={p.id} post={p} onChange={replace} onRemoved={(id) => setPosts((l) => l.filter((x) => x.id !== id))} onUser={onUser} onShop={onShop} />)}
          {state === 'ready' && next && <div className="pst-more"><button className="btn" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show more'}</button></div>}
        </div>
      </div>
    </section>
  );
}
