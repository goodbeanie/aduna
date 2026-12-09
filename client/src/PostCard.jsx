import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';
import { imageUrl } from './image.js';
import { InviteBox } from './Invite.jsx';
import ReportModal from './ReportModal.jsx';
import { askConfirm, toast } from './Dialogs.jsx';
import { ago, nameOf, compact, postLink } from './postfmt.js';
import ShareSheet from './ShareSheet.jsx';
import { postToken } from './PostShare.jsx';
import { PicArrows, PicStrip, picsOf, usePics } from './PostPics.jsx';
import { parseRecapShare } from './recap.js';
import { RecapReel, RecapShareCard } from './RecapShare.jsx';
import './posttags.css';
import ProfileSong, { songUrl } from './ProfileSong.jsx';
import ReelSong, { SongLine } from './ReelSong.jsx';
import { setPostSound, usePostSound } from './postsound.js';
import { usePostColor } from './postcolor.js';

// One post, as drawn on the Posts page (Posts.jsx): the author, the text, the picture, an attached server or shop item, and the action bar
// (like, comment, share and a "…" menu, each with its count).
const MAX_COMMENT = 500; // LIMITS.comment in server/posts.js

const videoUrl = (id) => `/api/posts/video/${id}`;
let heartId = 0; // keys for the hearts of a double tap (see PostCard)


// The video of a post. In the feed (reel) it plays by itself, without sound, while it is mostly on screen, loops, and a tap on it pauses or plays it
// (the sound button turns the sound on or off for all of them); in a card it has the browser's own controls and waits to be played.
function PostVideo({ video, reel }) {
  const ref = useRef(null);
  const [sound, changeSound] = usePostSound();
  const [stopped, setStopped] = useState(false); // paused by a tap (not by scrolling away)
  useEffect(() => {
    const el = ref.current;
    if (!el || !reel || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && e.intersectionRatio >= 0.6) {
        setStopped(false);
        el.play().catch((err) => {
          // Some browsers (iPhone Safari above all) will not start a video with sound on its own, even after the person turned the sound on. Rather than
          // leave it stuck on its first frame, it plays without sound and the shared sound goes back to off: one tap on the speaker turns it on again.
          if (err && err.name === 'NotAllowedError' && !el.muted) { el.muted = true; setPostSound(false); el.play().catch(() => {}); }
        });
      } else el.pause();
    }, { threshold: [0, 0.6] });
    io.observe(el);
    return () => io.disconnect();
  }, [reel, video.id]);
  // A tap pauses or plays after a moment, so that the two taps of a double tap (a like, see PostCard) do not flicker the video on the way.
  const tapTimer = useRef(0);
  useEffect(() => () => clearTimeout(tapTimer.current), []);
  const tap = (e) => {
    clearTimeout(tapTimer.current);
    if (e.detail > 1) return; // the second tap of a double tap: not a pause
    tapTimer.current = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      if (el.paused) { setStopped(false); el.play().catch(() => {}); } else { setStopped(true); el.pause(); }
    }, 220);
  };
  if (reel) {
    return (
      <>
        <video ref={ref} className="rl-video" src={videoUrl(video.id)} loop muted={!sound} playsInline preload="metadata" aria-label="Video" onClick={tap} />
        {stopped && <span className="rl-paused" aria-hidden="true"><Icon name="play" size={34} /></span>}
        <button type="button" className="rl-mute" title={sound ? 'Sound off' : 'Sound on'} aria-label={sound ? 'Turn the sound off' : 'Turn the sound on'} aria-pressed={sound} onClick={() => changeSound(!sound)}>
          <Icon name={sound ? 'speaker' : 'speakeroff'} size={20} />
        </button>
      </>
    );
  }
  return <video ref={ref} className="pst-video" src={videoUrl(video.id)} controls muted={!sound} onVolumeChange={(e) => changeSound(!e.currentTarget.muted)} playsInline preload="metadata" aria-label="Video" width={video.width || undefined} height={video.height || undefined} style={video.width && video.height ? { aspectRatio: `${video.width} / ${video.height}` } : undefined} />;
}

// The text of a post with its #hashtags and @names as buttons. Same word rules as TAG and MENTION in server/posts.js; an @name only
// becomes a button when the server says it is a real person (post.mentions).
const TAGS = /(^|[^\p{L}\p{N}_&#@])(?:#([\p{L}\p{N}_]{1,40})|@([A-Za-z0-9_]{3,20}))/gu;
function PostText({ text, mentions, onTag, onUser }) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(TAGS)) {
    const start = m.index + m[1].length, end = m.index + m[0].length;
    const word = m[2] || m[3];
    const person = m[3] && mentions ? mentions[word.toLowerCase()] : null;
    if (m[2] ? !onTag : !(person && onUser)) continue;
    if (start > last) out.push(text.slice(last, start));
    out.push(m[2]
      ? <button key={start} type="button" className="pst-tag" onClick={() => onTag('#' + word.toLowerCase())}>#{word}</button>
      : <button key={start} type="button" className="pst-tag pst-mention" onClick={() => onUser(person)}>@{word}</button>);
    last = end;
  }
  if (!out.length) return text;
  if (last < text.length) out.push(text.slice(last));
  return out;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no clipboard permission: try the old way below */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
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

// The comments under a post: each one can be liked and answered, its writer can edit it, and its writer, the post's author or a moderator can delete it.
// Replies are one level deep: they hang under the comment they answer (answering a reply puts yours under the same comment, starting with @theirname).
function Comments({ post, onCount, onUser }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [replying, setReplying] = useState(null); // id of the comment being answered
  const [replyText, setReplyText] = useState('');
  const [editing, setEditing] = useState(null); // id of the comment being edited
  const [editText, setEditText] = useState('');
  useEffect(() => {
    let live = true;
    api(`/posts/${post.id}/comments`).then((r) => { if (live) setList(r.comments); }).catch((e) => { if (live) { setList([]); setErr(e.message); } });
    return () => { live = false; };
  }, [post.id]);

  async function add(body, done) {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api(`/posts/${post.id}/comments`, { method: 'POST', body });
      setList((l) => [...(l || []), r.comment]); onCount(r.comments); done();
    } catch (x) { setErr(x.message); }
    setBusy(false);
  }
  function send(e) {
    e.preventDefault();
    if (text.trim()) add({ text }, () => setText(''));
  }
  function sendReply(e, c) {
    e.preventDefault();
    if (replyText.trim()) add({ text: replyText, parent: c.id }, () => { setReplying(null); setReplyText(''); });
  }
  function startReply(c) {
    if (replying === c.id) { setReplying(null); return; }
    setEditing(null); setReplying(c.id);
    setReplyText(c.parent && c.user && c.user.username ? `@${c.user.username} ` : ''); // a reply to a reply says who it is for
  }
  function startEdit(c) { setReplying(null); setEditing(c.id); setEditText(c.text); }
  async function saveEdit(e, c) {
    e.preventDefault();
    if (!editText.trim() || busy) return;
    if (editText.trim() === c.text) { setEditing(null); return; }
    setBusy(true); setErr('');
    try {
      const r = await api(`/posts/${post.id}/comments/${c.id}`, { method: 'PATCH', body: { text: editText } });
      setList((l) => l.map((x) => (x.id === c.id ? r.comment : x))); setEditing(null);
    } catch (x) { setErr(x.message); }
    setBusy(false);
  }
  async function like(c) {
    setErr('');
    try {
      const r = await api(`/posts/${post.id}/comments/${c.id}/like`, { method: 'POST' });
      setList((l) => l.map((x) => (x.id === c.id ? { ...x, liked: r.liked, likes: r.likes } : x)));
    } catch (x) { setErr(x.message); }
  }
  async function remove(c) {
    const replies = (list || []).filter((x) => x.parent === c.id).length;
    if (replies && !(await askConfirm({ title: 'Delete comment', body: `This comment has ${replies === 1 ? 'a reply' : replies + ' replies'}, which will be deleted too.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      const r = await api(`/posts/${post.id}/comments/${c.id}`, { method: 'DELETE' });
      setList((l) => l.filter((x) => x.id !== c.id && x.parent !== c.id)); onCount(r.comments);
    } catch (x) { setErr(x.message); }
  }

  function item(c) {
    const isEditing = editing === c.id;
    return (
      <div className={'pst-comment' + (c.parent ? ' pst-reply' : '')}>
        <Avatar user={c.user} size={c.parent ? 22 : 26} />
        <div className="pst-comment-main">
          <span>
            {c.user && onUser ? <button type="button" className="pst-name-btn" onClick={() => onUser(c.user.id)}><b>{nameOf(c.user)}</b></button> : <b>{nameOf(c.user)}</b>}
            {' '}<span className="muted small">{ago(c.at)}</span>
            {c.edited && <span className="muted small" title={'Edited ' + new Date(c.edited).toLocaleString()}> (edited)</span>}
          </span>
          {isEditing ? (
            <form className="pst-comment-form" onSubmit={(e) => saveEdit(e, c)}>
              <input autoFocus value={editText} maxLength={MAX_COMMENT} onChange={(e) => setEditText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }} aria-label="Edit your comment" disabled={busy} />
              <button className="btn primary small-btn" disabled={busy || !editText.trim()}>Save</button>
              <button type="button" className="btn small-btn" onClick={() => setEditing(null)}>Cancel</button>
            </form>
          ) : (
            <>
              <p>{c.text}</p>
              <div className="pst-comment-acts">
                <button type="button" className={'pst-cact' + (c.liked ? ' on' : '')} onClick={() => like(c)} aria-pressed={c.liked} title={c.liked ? 'Unlike' : 'Like'} aria-label={`${c.liked ? 'Unlike' : 'Like'} this comment, ${c.likes} likes`}>
                  <Icon name="heart" size={15} style={c.liked ? { fill: 'currentColor' } : undefined} />{c.likes > 0 && <span className="pst-n">{compact(c.likes)}</span>}
                </button>
                <button type="button" className={'pst-cact' + (replying === c.id ? ' on' : '')} onClick={() => startReply(c)} aria-expanded={replying === c.id}><Icon name="reply" size={15} /> Reply</button>
                {c.mine && <button type="button" className="pst-cact" onClick={() => startEdit(c)}><Icon name="edit" size={15} /> Edit</button>}
                {(c.mine || post.mine) && <button type="button" className="pst-cact" onClick={() => remove(c)} title="Delete comment" aria-label="Delete comment"><Icon name="trash" size={15} /> Delete</button>}
              </div>
            </>
          )}
          {replying === c.id && (
            <form className="pst-comment-form" onSubmit={(e) => sendReply(e, c)}>
              <input autoFocus value={replyText} maxLength={MAX_COMMENT} onChange={(e) => setReplyText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setReplying(null); } }} placeholder={`Reply to ${nameOf(c.user)}`} aria-label={`Reply to ${nameOf(c.user)}`} disabled={busy} />
              <button className="btn primary small-btn" disabled={busy || !replyText.trim()}>Reply</button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const tops = list ? list.filter((c) => !c.parent) : [];
  return (
    <div className="pst-comments">
      {list === null && <p className="muted small">Loading…</p>}
      {list && list.length === 0 && !err && <p className="muted small">No comments yet.</p>}
      {tops.map((c) => {
        const replies = list.filter((x) => x.parent === c.id);
        return (
          <div key={c.id} className="pst-thread">
            {item(c)}
            {replies.length > 0 && <div className="pst-replies">{replies.map((r) => <React.Fragment key={r.id}>{item(r)}</React.Fragment>)}</div>}
          </div>
        );
      })}
      <form className="pst-comment-form" onSubmit={send}>
        <input value={text} maxLength={MAX_COMMENT} onChange={(e) => setText(e.target.value)} placeholder="Write a comment" aria-label="Write a comment" disabled={busy} />
        <button className="btn primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      {err && <div className="error">{err}</div>}
    </div>
  );
}

// The "…" menu: closes on a click outside it and on Escape.
function MoreMenu({ post, onInterest, onFollow, onDelete, onReport, onCopy, go }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const run = (fn) => () => { setOpen(false); fn(); };
  const href = '/posts/' + post.id;
  return (
    <div className="pst-more-wrap" ref={box}>
      <button className={'pst-act pst-act-icon' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title="More" aria-label="More"><Icon name="more" size={20} /></button>
      {open && (
        <div className="pst-menu" role="menu">
          <a role="menuitem" href={href} onClick={(e) => { if (go && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); setOpen(false); go(href); } }}><Icon name="expand" size={15} /> Open post</a>
          <button role="menuitem" onClick={run(onCopy)}><Icon name="link" size={15} /> Copy link</button>
          {!post.mine && <button role="menuitemcheckbox" aria-checked={post.interest === 1} onClick={run(() => onInterest(1))}><Icon name={post.interest === 1 ? 'check' : 'plus'} size={15} /> Interested</button>}
          {!post.mine && <button role="menuitemcheckbox" aria-checked={post.interest === -1} onClick={run(() => onInterest(-1))}><Icon name={post.interest === -1 ? 'check' : 'close'} size={15} /> Not interested</button>}
          {!post.mine && post.author && <button role="menuitem" onClick={run(onFollow)}><Icon name="user" size={15} /> {post.following ? 'Unfollow' : 'Follow'} {nameOf(post.author)}</button>}
          {post.mine
            ? <button role="menuitem" className="danger" onClick={run(onDelete)}><Icon name="trash" size={15} /> Delete post</button>
            : <button role="menuitem" className="danger" onClick={run(onReport)}><Icon name="flag" size={15} /> Report post</button>}
        </div>
      )}
    </div>
  );
}

const hueOf = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

// Views: a post counts as seen once about half of it (or half the screen, for a tall one) has been on screen for a second, in a tab that is showing.
// Each post is sent once per tab and the server spaces repeats out too; your own posts are not sent. The count is only for the analytics page.
const viewSent = new Set();
function useCountView(post) {
  const ref = useRef(null);
  const skip = !!post.mine || viewSent.has(post.id);
  useEffect(() => {
    const el = ref.current;
    if (skip || !el || typeof IntersectionObserver === 'undefined') return undefined;
    let timer = 0;
    const io = new IntersectionObserver(([e]) => {
      clearTimeout(timer);
      const enough = e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= window.innerHeight * 0.5);
      if (!enough) return;
      timer = setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        viewSent.add(post.id);
        io.disconnect();
        api(`/posts/${post.id}/view`, { method: 'POST' }).catch(() => { viewSent.delete(post.id); });
      }, 1000);
    }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    io.observe(el);
    return () => { clearTimeout(timer); io.disconnect(); };
  }, [post.id, skip]);
  return ref;
}

// post: what GET /api/posts gives. onChange(post) swaps in a new copy; onRemoved(id) after a delete; onFollow(authorId, following) after the menu followed or
// unfollowed (the page updates every post by that author). onUser(id) opens a profile, onShop() the shop, onTag('#tag') searches a hashtag, onSong(song) opens the posts with that song, go(href) moves around inside the page.
// reel draws the post full height, one to a screen, with the buttons down the side (the feed); without it the post is a card in a list (profiles, one post).
export default function PostCard({ post, onChange, onRemoved, onFollow, onUser, onShop, onTag, onSong, go, reel = false, forYou = false }) {
  const [open, setOpen] = useState(false);
  const [capOpen, setCapOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [hearts, setHearts] = useState([]); // the hearts that pop up where the feed was double tapped, until their animation ends
  const viewRef = useCountView(post);
  const pics = picsOf(post);
  const recapShare = useMemo(() => (post.recap ? parseRecapShare(post.recap) : null), [post.recap]);
  const tags = Array.isArray(post.tags) ? post.tags : [];
  const strip = usePics(pics.length); // the sideways row of a post with several pictures
  const glow = usePostColor(reel && pics.length ? pics[0].id : null, hueOf(post.id)); // the main colour of the post: the glow beside it on a wide screen (reels only)

  async function like() {
    if (busy) return;
    setBusy(true);
    try { const r = await api(`/posts/${post.id}/like`, { method: 'POST' }); onChange({ ...post, liked: r.liked, likes: r.likes }); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function countShare() { // the link is out; the server only counts it (once per person)
    try { const r = await api(`/posts/${post.id}/share`, { method: 'POST' }); onChange({ ...post, shares: r.shares }); } catch { /* the count is a nicety */ }
  }
  function share() { setSharing(true); } // the same sheet the yearly recap uses: friends, servers, copy, the device's share menu
  async function copy(counts) {
    if (await copyText(postLink(post.id))) { toast('Link copied'); if (counts) countShare(); }
    else toast('Could not copy the link', 'error');
  }
  // tapping the one already picked takes it back
  async function interest(value) {
    try {
      const r = await api(`/posts/${post.id}/interest`, { method: 'PUT', body: { value: post.interest === value ? 0 : value } });
      toast(r.interest === 1 ? 'You’ll see more like this' : r.interest === -1 ? 'You’ll see less like this' : 'Choice removed');
      if (r.interest === -1 && forYou) onRemoved(post.id);
      else onChange({ ...post, interest: r.interest });
    } catch (e) { toast(e.message, 'error'); }
  }
  async function follow() {
    if (!post.author) return;
    try {
      await api('/follow/' + post.author.id, { method: post.following ? 'DELETE' : 'PUT' });
      onFollow(post.author.id, !post.following);
      toast(post.following ? `Unfollowed ${nameOf(post.author)}` : `Following ${nameOf(post.author)}`);
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!(await askConfirm({ title: 'Delete post', body: 'Delete this post' + (post.video ? ' and its video' : pics.length > 1 ? ' and its pictures' : pics.length ? ' and its picture' : '') + '? This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/posts/${post.id}`, { method: 'DELETE' }); onRemoved(post.id); }
    catch (e) { toast(e.message, 'error'); }
  }

  // A double tap on the post likes it (it never takes a like back) and a heart pops up where the finger was, even if the post was liked already.
  const doubleTap = (e) => {
    if (e.target.closest && e.target.closest('button, a')) return;
    if (!post.liked) like();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX ? e.clientX - r.left : r.width / 2, y = e.clientY ? e.clientY - r.top : r.height / 2;
    setHearts((l) => [...l.slice(-3), { id: ++heartId, x, y, rot: Math.round(Math.random() * 24 - 12) }]);
  };
  // One tap on a reel with a song pauses or resumes the song. Like a video's tap it waits a moment, so the two taps of a double tap (a like) leave it playing.
  const [songTap, setSongTap] = useState(0);
  const songTimer = useRef(0);
  useEffect(() => () => clearTimeout(songTimer.current), []);
  const tapSong = (e) => {
    clearTimeout(songTimer.current);
    if (e.detail > 1 || (e.target.closest && e.target.closest('button, a, input, .rl-info'))) return;
    songTimer.current = setTimeout(() => setSongTap((n) => n + 1), 220);
  };
  const heartEls = hearts.map((h) => (
    <span key={h.id} className={reel ? 'rl-heart' : 'pst-heart'} style={{ left: h.x, top: h.y, '--rot': h.rot + 'deg' }} aria-hidden="true" onAnimationEnd={() => setHearts((l) => l.filter((x) => x.id !== h.id))}>
      <Icon name="heart" size={96} style={{ fill: 'currentColor' }} />
    </span>
  ));

  const href = '/posts/' + post.id;
  const dialogs = (
    <>
      {reporting && <ReportModal kind="post" info={{ name: nameOf(post.author) }} path={`/posts/${post.id}/report`} onClose={() => setReporting(false)} />}
      {sharing && <ShareSheet what="post" link={postLink(post.id)} text={`${nameOf(post.author)} on Aduna`} title={`${nameOf(post.author)} on Aduna`} message={postToken(post.id)} onClose={() => setSharing(false)} onShared={countShare} />}
    </>
  );

  if (reel) {
    const author = post.author || { id: 'gone', username: 'deleted', displayName: 'Deleted user', avatarColor: '#8c6b4f' };
    const hue = hueOf(post.id);
    const caption = post.text ? <PostText text={post.text} mentions={post.mentions} onTag={onTag} onUser={onUser} /> : null;
    const longCaption = (post.text || '').length > 110 || (post.text || '').includes('\n');
    const songSrc = post.song ? songUrl(post.song) : '';
    const toggleCaption = (e) => { if (longCaption && !e.target.closest('button')) setCapOpen(!capOpen); };
    return (
      <article className={'rl' + (songSrc ? ' has-song' : '')} ref={viewRef} data-post={post.id} aria-label={`Post by ${nameOf(post.author)}`} style={glow ? { '--gh': glow.h, '--gs': glow.s + '%', '--gl': glow.l + '%' } : undefined}>
        <div className={'rl-glow' + (glow ? ' on' : '')} aria-hidden="true" />
        <div className="rl-frame">
          <div className="rl-stage" onDoubleClick={doubleTap} onClick={songSrc ? tapSong : undefined}>
            {pics.length > 1 ? (
              <PicStrip pics={pics} state={strip} variant="reel" />
            ) : pics.length ? (
              <>
                <img className="rl-bg" src={imageUrl(pics[0].id)} alt="" aria-hidden="true" loading="lazy" />
                <img className="rl-pic" src={imageUrl(pics[0].id)} alt="" loading="lazy" draggable="false" />
              </>
            ) : post.video ? (
              <PostVideo video={post.video} reel />
            ) : recapShare ? (
              <RecapReel share={recapShare} />
            ) : (
              <div className="rl-plain" style={{ background: `linear-gradient(160deg, hsl(${hue} 38% 26%), hsl(${(hue + 40) % 360} 42% 12%))` }}>
                {caption && <p>{caption}</p>}
              </div>
            )}
            {post.hidden && <div className="rl-hidden">Other people reported this post, so only you can see it until a moderator looks at it.</div>}
            {heartEls}
            {songSrc && <ReelSong song={post.song} onOpen={onSong} tap={songTap} showPaused={!post.video} muteButton={!post.video} />}
            <div className="rl-info">
              <div className="rl-who">
                <button type="button" className="rl-author" onClick={() => post.author && onUser(post.author.id)} disabled={!post.author}>
                  <Avatar user={author} size={34} /><b>{nameOf(post.author)}</b>
                </button>
                {!post.mine && post.author && !post.following && <button type="button" className="rl-follow" onClick={follow}>Follow</button>}
                <a className="rl-when" href={href} title={new Date(post.createdAt).toLocaleString()} onClick={(e) => { if (go && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); go(href); } }}>{ago(post.createdAt)}</a>
              </div>
              {(pics.length > 0 || post.video || recapShare) && caption && <p className={'rl-cap' + (capOpen ? ' open' : '') + (longCaption ? ' long' : '')} onClick={toggleCaption}>{caption}</p>}
              {tags.length > 0 && <div className="rl-tags">{tags.map((t) => <button key={t} type="button" className="rl-tag" onClick={() => onTag('#' + t)}>#{t}</button>)}</div>}
              {songSrc && <SongLine song={post.song} onOpen={onSong} />}
              {post.attach && <div className="rl-attach"><Attachment a={post.attach} onShop={onShop} /></div>}
            </div>
          </div>
          {pics.length > 1 && <PicArrows state={strip} />}
          <div className="rl-rail">
            <button type="button" className={'rl-btn' + (post.liked ? ' on' : '')} onClick={like} disabled={busy} aria-pressed={post.liked} title={post.liked ? 'Unlike' : 'Like'} aria-label={`${post.liked ? 'Unlike' : 'Like'}, ${post.likes} likes`}>
              <Icon name="heart" size={28} style={post.liked ? { fill: 'currentColor' } : undefined} /><span className="pst-n">{compact(post.likes)}</span>
            </button>
            <button type="button" className={'rl-btn' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open} title="Comments" aria-label={`Comments, ${post.comments}`}>
              <Icon name="message" size={28} /><span className="pst-n">{compact(post.comments)}</span>
            </button>
            <button type="button" className="rl-btn" onClick={share} title="Share" aria-label={`Share, ${post.shares || 0} shares`}>
              <Icon name="send" size={28} /><span className="pst-n">{compact(post.shares || 0)}</span>
            </button>
            <MoreMenu post={post} onInterest={interest} go={go} onCopy={() => copy(false)} onFollow={follow} onDelete={remove} onReport={() => setReporting(true)} />
          </div>
          {open && (
            <div className="rl-sheet" role="dialog" aria-label="Comments">
              <div className="rl-sheet-head"><b>Comments</b><button type="button" className="icon-btn" title="Close comments" aria-label="Close comments" onClick={() => setOpen(false)}><Icon name="close" size={18} /></button></div>
              <Comments post={post} onCount={(n) => onChange({ ...post, comments: n })} onUser={onUser} />
            </div>
          )}
        </div>
        {dialogs}
      </article>
    );
  }

  return (
    <article className="pst-card" ref={viewRef}>
      <header className="pst-head">
        <button className="pst-who" onClick={() => post.author && onUser(post.author.id)} disabled={!post.author}>
          <Avatar user={post.author || { id: 'gone', username: 'deleted', displayName: 'Deleted user', avatarColor: '#8c6b4f' }} size={38} />
          <span><b>{nameOf(post.author)}</b>{post.author && post.author.username && <span className="muted small">@{post.author.username}</span>}</span>
        </button>
        <a className="pst-when muted small" href={href} title={new Date(post.createdAt).toLocaleString()} onClick={(e) => { if (go && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); go(href); } }}>{ago(post.createdAt)}</a>
      </header>
      {post.hidden && <div className="pst-hidden"><Icon name="alert" size={14} className="inline-icon" /> Other people reported this post, so only you can see it until a moderator looks at it.</div>}
      {post.text && <p className="pst-text"><PostText text={post.text} mentions={post.mentions} onTag={onTag} onUser={onUser} /></p>}
      {tags.length > 0 && <div className="pst-tags">{tags.map((t) => <button key={t} type="button" className="pst-tag" onClick={() => onTag('#' + t)}>#{t}</button>)}</div>}
      {pics.length > 1 && <div className="pst-media pst-media-many" onDoubleClick={doubleTap}><PicStrip pics={pics} state={strip} arrows />{heartEls}</div>}
      {pics.length === 1 && (
        <div className="pst-media pst-media-one" onDoubleClick={doubleTap}>
          <img className="pst-pic" src={imageUrl(pics[0].id)} width={pics[0].width || undefined} height={pics[0].height || undefined} style={pics[0].width && pics[0].height ? { aspectRatio: `${pics[0].width} / ${pics[0].height}` } : undefined} alt="" loading="lazy" draggable="false" />
          {heartEls}
        </div>
      )}
      {post.video && <PostVideo video={post.video} />}
      {post.song && <div className="pst-song"><ProfileSong song={post.song} heading={false} /></div>}
      {recapShare && <RecapShareCard share={recapShare} back="Back to posts" />}
      {post.attach && <Attachment a={post.attach} onShop={onShop} />}
      <footer className="pst-foot">
        <button className={'pst-act' + (post.liked ? ' on' : '')} onClick={like} disabled={busy} aria-pressed={post.liked} title={post.liked ? 'Unlike' : 'Like'} aria-label={`${post.liked ? 'Unlike' : 'Like'}, ${post.likes} likes`}>
          <Icon name="heart" size={20} style={post.liked ? { fill: 'currentColor' } : undefined} /> <span className="pst-n">{compact(post.likes)}</span>
        </button>
        <button className={'pst-act' + (open ? ' on' : '')} onClick={() => setOpen(!open)} aria-expanded={open} title="Comments" aria-label={`Comments, ${post.comments}`}>
          <Icon name="message" size={20} /> <span className="pst-n">{compact(post.comments)}</span>
        </button>
        <button className="pst-act" onClick={share} title="Share" aria-label={`Share, ${post.shares || 0} shares`}>
          <Icon name="send" size={20} /> <span className="pst-n">{compact(post.shares || 0)}</span>
        </button>
        <span className="pst-grow" />
        <MoreMenu post={post} onInterest={interest} go={go} onCopy={() => copy(false)} onFollow={follow} onDelete={remove} onReport={() => setReporting(true)} />
      </footer>
      {open && <Comments post={post} onCount={(n) => onChange({ ...post, comments: n })} onUser={onUser} />}
      {dialogs}
    </article>
  );
}
