import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon, Modal } from './ui.jsx';
import { toast } from './Dialogs.jsx';
import { compact, nameOf } from './postfmt.js';

// The Instagram-like part of a profile: Posts / Followers / Following / Likes, and a Follow button. Used by the profile page (Posts.jsx) and by the
// profile card (UserCard in Modals.jsx). The numbers come from GET /api/profiles/:id, so nothing is counted in the browser.

// { data, setData, error, reload } for one person. data = { user, stats: { posts, likes, followers, following }, followedByMe, followsMe }.
export function useProfile(userId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    let live = true;
    setError('');
    api('/profiles/' + encodeURIComponent(userId))
      .then((r) => { if (live) setData(r); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [userId]);
  useEffect(() => { setData(null); return load(); }, [load]);
  return { data, setData, error, reload: load };
}

// Put the answer of a follow / unfollow into the profile that is showing.
export const withFollow = (data, following, followers) => (data ? { ...data, followedByMe: following, stats: { ...data.stats, followers } } : data);

export function StatsRow({ stats, onPosts, onFollowers, onFollowing }) {
  const cell = (n, label, on) => {
    const inner = <><b>{compact(n)}</b><span>{label}</span></>;
    return on
      ? <button type="button" className="pf-stat" onClick={on} aria-label={`${n} ${label.toLowerCase()}`}>{inner}</button>
      : <div className="pf-stat" aria-label={`${n} ${label.toLowerCase()}`}>{inner}</div>;
  };
  return (
    <div className="pf-stats">
      {cell(stats.posts, 'Posts', onPosts)}
      {cell(stats.followers, 'Followers', onFollowers)}
      {cell(stats.following, 'Following', onFollowing)}
      {cell(stats.likes, 'Likes')}
    </div>
  );
}

// Follow / Following. `onChange(following, followers)` after the server answered.
export function FollowButton({ userId, following, followsMe, onChange, full, small }) {
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api('/follow/' + userId, { method: following ? 'DELETE' : 'PUT' });
      onChange(r.following, r.followers);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  const label = following ? 'Following' : followsMe ? 'Follow back' : 'Follow';
  return (
    <button type="button" className={'btn' + (following ? '' : ' primary') + (full ? ' full' : '') + (small ? ' small-btn' : '')} onClick={toggle} disabled={busy} aria-pressed={following} title={following ? 'Unfollow' : undefined}>
      {following ? <Icon name="check" size={15} className="inline-icon" /> : <Icon name="plus" size={15} className="inline-icon" />} {busy ? '…' : label}
    </button>
  );
}

// The stats and the Follow button for the profile card (a modal). Nothing is drawn for yourself except the numbers.
export function CardStats({ user, self }) {
  const { data, setData } = useProfile(user.id);
  if (data && !data.stats.posts) return null;
  if (!data) return null;
  return (
    <div className="pf-card-block">
      <StatsRow stats={data.stats} />
      {!self && <FollowButton userId={user.id} following={data.followedByMe} followsMe={data.followsMe} full onChange={(f, n) => setData((d) => withFollow(d, f, n))} />}
    </div>
  );
}

// Followers or following of one person, in a dialog. `onUser(id)` opens somebody's profile.
export function PeopleModal({ userId, kind, onClose, onUser, meId }) {
  const [people, setPeople] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api(`/profiles/${encodeURIComponent(userId)}/${kind}`).then((r) => { if (live) setPeople(r.people); }).catch((e) => { if (live) { setPeople([]); setErr(e.message); } });
    return () => { live = false; };
  }, [userId, kind]);
  const set = (id, following) => setPeople((l) => l.map((p) => (p.id === id ? { ...p, following } : p)));
  return (
    <Modal title={kind === 'followers' ? 'Followers' : 'Following'} onClose={onClose}>
      {people === null && <p className="muted">Loading…</p>}
      {err && <div className="error">{err}</div>}
      {people && people.length === 0 && !err && <p className="muted">{kind === 'followers' ? 'Nobody follows them yet.' : 'They are not following anybody yet.'}</p>}
      <ul className="pf-people">
        {(people || []).map((p) => (
          <li key={p.id}>
            <button type="button" className="pf-person" onClick={() => { onClose(); onUser(p.id); }}>
              <Avatar user={p} size={36} />
              <span><b>{nameOf(p)}</b><span className="muted small">@{p.username}</span></span>
            </button>
            {p.id !== meId && <FollowButton userId={p.id} following={p.following} small onChange={(f) => set(p.id, f)} />}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
