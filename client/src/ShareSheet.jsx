import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, connectSocket, emitAck } from './api.js';
import { Avatar, Icon, ServerIcon } from './ui.jsx';
import { loadKey, saveKey, unlockIdentity, encryptFor } from './crypto.js';
import { toast } from './Dialogs.jsx';
import './sharesheet.css';

// Share a link to something (the yearly recap sends `text` as well). Send it to a friend (an end-to-end
// encrypted DM, exactly like inside Aduna: the key is kept on this device) or to a server (its first text channel), copy it, or open the
// device's own share menu. `onShared` runs after each successful share. `message`, when given, is what a friend or a server gets instead of the
// text and link (the recap sends a token that chat draws as a video card); copy and the device menu still use the text.
const wrapDm = (text) => JSON.stringify({ v: 1, t: text, a: [] }); // the envelope Aduna's DMs use
const firstText = (s) => (s.channels || []).find((c) => (c.type || 'text') === 'text');
const nameOf = (u) => u.displayName || u.username || 'Someone';
// Who this device shared with last, newest first, so they show up at the front of the lists. Read once when the sheet opens so the tiles do not jump around while you tap.
const RECENT_KEY = 'aduna.share.recent';
const readRecent = () => { try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 40) : []; } catch { return []; } };
const rememberRecent = (id) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 40))); } catch { /* storage is blocked: the order just stays as it was */ } };
const byRecent = (list, recent) => {
  const rank = (x) => { const i = recent.indexOf(x.id); return i < 0 ? 1e9 : i; };
  return list.map((x, i) => [x, i]).sort((a, b) => (rank(a[0]) - rank(b[0])) || a[1] - b[1]).map((p) => p[0]);
};

const LinkIcon = () => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 14a4.500 4.500 0 0 0 6.400.4l3-3a4.500 4.500 0 0 0-6.400-6.400l-1.100 1.100" /><path d="M14 10a4.500 4.500 0 0 0-6.400-.4l-3 3a4.500 4.500 0 0 0 6.400 6.400l1.100-1.100" /></svg>;
const MoreIcon = () => <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.900" /><circle cx="12" cy="12" r="1.900" /><circle cx="19" cy="12" r="1.900" /></svg>;

// `onPost(caption)`, when given, adds a Post button that puts the thing on the Posts feed.
export default function ShareSheet({ link, text, message, title, what = 'link', onPost, onClose, onShared }) {
  const [draft, setDraft] = useState(null); // { text, busy, err } while writing the post
  const body = text ? `${text}\n${link}` : link; // what the clipboard gets
  const sent = message || body; // what a friend or a server gets
  const [friends, setFriends] = useState(null);
  const [servers, setServers] = useState(null);
  const [q, setQ] = useState('');
  const [note, setNote] = useState(''); // an optional message that goes out right after the shared thing
  const recent = useRef(readRecent());
  const [done, setDone] = useState({}); // id -> 'sending' | 'sent'
  const [unlock, setUnlock] = useState(null); // { f, pw, busy, err } when this browser does not hold the message key yet
  const [manual, setManual] = useState(false); // the clipboard was blocked: show the link to copy by hand
  const key = useRef(null);
  const keyReady = useRef(null);
  const sock = useRef(null);

  useEffect(() => {
    let live = true;
    keyReady.current = (async () => {
      try { const { user } = await api('/me'); key.current = await loadKey(user.id); } catch { /* a friend send will ask for the password */ }
    })();
    api('/friends').then((r) => live && setFriends(r.friends || [])).catch(() => live && setFriends([]));
    api('/servers').then((r) => live && setServers((r.servers || []).filter(firstText))).catch(() => live && setServers([]));
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => { live = false; document.removeEventListener('keydown', esc); if (sock.current) sock.current.disconnect(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const mark = (id, v) => setDone((d) => ({ ...d, [id]: v }));
  const socket = () => { if (!sock.current) sock.current = connectSocket(); return sock.current; };

  const toFriend = async (f) => {
    if (done[f.id]) return;
    const extra = note.trim();
    mark(f.id, 'sending');
    try {
      await keyReady.current;
      // Messages are end-to-end encrypted with a key that is kept per browser. A browser that has never signed in here (or was cleared)
      // does not have it yet: ask for the password once, open the key with it, keep it, and carry on with the send.
      if (!key.current) { mark(f.id, ''); setUnlock({ f, pw: '', busy: false, err: '' }); return; }
      if (!f.publicKey) throw new Error(nameOf(f) + ' has not set up messages yet.');
      const enc = await encryptFor(key.current, f.publicKey, wrapDm(sent));
      await emitAck(socket(), 'dm:send', { to: f.id, ...enc, files: [] });
      mark(f.id, 'sent'); onShared(); rememberRecent(f.id);
      if (extra) {
        try {
          const encNote = await encryptFor(key.current, f.publicKey, wrapDm(extra));
          await emitAck(socket(), 'dm:send', { to: f.id, ...encNote, files: [] });
        } catch { toast('Shared, but your message did not send', 'error'); }
      }
    } catch (e) { mark(f.id, ''); toast(e.message || 'Could not send', 'error'); }
  };
  const unlockNow = async () => {
    if (!unlock || !unlock.pw || unlock.busy) return;
    const { f, pw } = unlock;
    setUnlock({ ...unlock, busy: true, err: '' });
    try {
      const { user, encPrivKey } = await api('/me');
      if (!encPrivKey) throw new Error('This account has no message key yet. Open Aduna and sign in once.');
      let k;
      try { k = await unlockIdentity(encPrivKey, pw); } catch { throw new Error('That password is not right.'); }
      try { await saveKey(user.id, k); } catch { /* it still works for this popup */ }
      key.current = k;
      setUnlock(null);
      toFriend(f);
    } catch (e) { setUnlock((u) => (u ? { ...u, busy: false, err: e.message || 'Could not unlock' } : u)); }
  };
  const toServer = async (s) => {
    if (done[s.id]) return;
    const extra = note.trim();
    mark(s.id, 'sending');
    try {
      const ch = firstText(s);
      await emitAck(socket(), 'message:send', { channelId: ch.id, content: sent });
      mark(s.id, 'sent'); onShared(); rememberRecent(s.id);
      toast(`Sent to ${s.name} #${ch.name || 'channel'}`);
      if (extra) await emitAck(socket(), 'message:send', { channelId: ch.id, content: extra }).catch(() => toast('Shared, but your message did not send', 'error'));
    } catch (e) { mark(s.id, ''); toast(e.message || 'Could not send', 'error'); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(body); toast(text ? 'Copied' : 'Link copied'); onShared(); }
    catch { setManual(true); } // clipboard blocked: show the link in the panel (selected, ready to copy) instead of the browser's prompt box
  };
  const more = async () => {
    if (!navigator.share) return copy();
    try { await navigator.share({ url: link, title: title || 'Aduna', ...(text ? { text } : {}) }); onShared(); }
    catch { /* closed without sharing */ }
  };

  const post = async () => {
    if (draft.busy) return;
    setDraft({ ...draft, busy: true, err: '' });
    try { await onPost(draft.text.trim()); onShared(); onClose(); }
    catch (e) { setDraft((d) => (d ? { ...d, busy: false, err: e.message || 'Could not post' } : d)); }
  };

  const ql = q.trim().toLowerCase();
  const fl = byRecent(friends || [], recent.current).filter((f) => !ql || (nameOf(f) + ' ' + (f.username || '')).toLowerCase().includes(ql));
  const sl = byRecent(servers || [], recent.current).filter((s) => !ql || String(s.name).toLowerCase().includes(ql));
  const many = (friends || []).length + (servers || []).length > 8;

  const tile = (id, label, avatar, onClick) => (
    <button key={id} type="button" className={'ss-tile' + (done[id] === 'sent' ? ' sent' : '')} onClick={onClick} disabled={done[id] === 'sending'} aria-label={(done[id] === 'sent' ? 'Sent to ' : 'Send to ') + label}>
      <span className="ss-ava">{avatar}{done[id] === 'sent' && <i className="ss-check" aria-hidden="true">✓</i>}{done[id] === 'sending' && <i className="ss-check ss-wait" aria-hidden="true">…</i>}</span>
      <span className="ss-name">{label}</span>
    </button>
  );

  return createPortal(
    <div className="ss-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ss-panel" role="dialog" aria-modal="true" aria-label={'Share this ' + what}>
        <div className="ss-head"><b>Share</b><button type="button" className="ss-x" onClick={onClose} aria-label="Close">✕</button></div>
        {unlock && (
          <div className="ss-unlock">
            <p>Enter your Aduna password to send messages from this browser. It never leaves your device.</p>
            <div className="ss-unlock-row">
              <input type="password" autoFocus autoComplete="current-password" value={unlock.pw} placeholder="Password" aria-label="Aduna password"
                onChange={(e) => setUnlock({ ...unlock, pw: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') unlockNow(); }} />
              <button type="button" disabled={unlock.busy || !unlock.pw} onClick={unlockNow}>{unlock.busy ? '…' : 'Unlock'}</button>
            </div>
            {unlock.err && <p className="ss-err">{unlock.err}</p>}
          </div>
        )}
        {manual && (
          <div className="ss-unlock">
            <p>Copy this link:</p>
            <div className="ss-unlock-row">
              <input readOnly autoFocus value={link} aria-label="Link to copy" onFocus={(e) => e.target.select()} onClick={(e) => e.target.select()} />
              <button type="button" onClick={() => setManual(false)}>Done</button>
            </div>
          </div>
        )}
        {draft && (
          <div className="ss-unlock">
            <p>Everyone on Posts will be able to watch this {what}.</p>
            <div className="ss-unlock-row">
              <input autoFocus value={draft.text} maxLength={2000} placeholder="Add a caption (optional)" aria-label="Caption"
                onChange={(e) => setDraft({ ...draft, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') post(); }} />
              <button type="button" disabled={draft.busy} onClick={post}>{draft.busy ? '…' : 'Post'}</button>
            </div>
            {draft.err && <p className="ss-err">{draft.err}</p>}
          </div>
        )}
        <input className="ss-msg" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Add a message (optional)" aria-label="Message to send with it" />
        {many && <input className="ss-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search friends and servers" aria-label="Search friends and servers" />}

        <div className="ss-label">Friends</div>
        {!friends && <p className="ss-note">Loading…</p>}
        {friends && !fl.length && <p className="ss-note">{friends.length ? 'No friends match.' : 'Add friends in Aduna to send ' + what + 's to them.'}</p>}
        {friends && fl.length > 0 && <div className="ss-row">{fl.map((f) => tile(f.id, nameOf(f), <Avatar user={f} size={52} />, () => toFriend(f)))}</div>}

        <div className="ss-label">Servers</div>
        {!servers && <p className="ss-note">Loading…</p>}
        {servers && !sl.length && <p className="ss-note">{servers.length ? 'No servers match.' : 'You are not in any server with a text channel.'}</p>}
        {servers && sl.length > 0 && <div className="ss-row">{sl.map((s) => tile(s.id, s.name, <ServerIcon server={s} size={52} />, () => toServer(s)))}</div>}

        <div className="ss-acts">
          {onPost && <button type="button" className="ss-act" onClick={() => setDraft((d) => d || { text: '', busy: false, err: '' })}><span className="ss-circle"><Icon name="plus" size={22} /></span><span>Post</span></button>}
          <button type="button" className="ss-act" onClick={copy}><span className="ss-circle"><LinkIcon /></span><span>{text ? 'Copy' : 'Copy link'}</span></button>
          <button type="button" className="ss-act" onClick={more}><span className="ss-circle"><MoreIcon /></span><span>More</span></button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
