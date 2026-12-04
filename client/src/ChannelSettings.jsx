import React, { useEffect, useRef, useState } from 'react';
import { Select } from './Controls.jsx';
import { api } from './api.js';
import { Icon } from './ui.jsx';
import EmojiPicker from './EmojiPicker.jsx';
import { UEmoji } from './Emoji.jsx';
import { askConfirm } from './Dialogs.jsx';
import { layoutOf, moveChannel, moveCategory, saveLayout } from './layout.js';
import { can, isOwner, belowMe, channelPerms, channelPermsFor } from './perms.js';

// The full-screen frame both pages share (same look as Server settings): a left list of sections and the content on the right.
// `dirty` makes Esc, the X and the back arrow ask before throwing away unsaved changes.
function SettingsPage({ title, label, tabs, tab, setTab, dirty, onClose, children }) {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const askingRef = useRef(false);
  const requestClose = useRef(async () => {});
  requestClose.current = async () => {
    if (!dirtyRef.current) return onClose();
    if (askingRef.current) return undefined;
    askingRef.current = true;
    const discard = await askConfirm({ title: 'Discard your changes?', body: 'You have changes that are not saved yet.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
    askingRef.current = false;
    if (discard) onClose();
    return undefined;
  };
  const close = () => requestClose.current();
  useEffect(() => {
    const h = (e) => { if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.overlay, .dlg-layer')) return; requestClose.current(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <div className="settings-screen" role="dialog" aria-label={label}>
      <nav className="settings-nav">
        <button className="icon-btn settings-navclose" onClick={close} aria-label={`Close ${label.toLowerCase()}`}><Icon name="close" size={20} /></button>
        <h2>{title}</h2>
        {tabs.map(([id, text, icon]) => (
          <button key={id} className={'settings-tab' + (tab === id ? ' on' : '')} onClick={() => setTab(id)}>
            <Icon name={icon} size={18} /><span>{text}</span>
          </button>
        ))}
      </nav>
      <main className="settings-main">
        <button className="icon-btn settings-close" onClick={close} aria-label={`Close ${label.toLowerCase()}`} title="Close (Esc)"><Icon name="close" size={20} /></button>
        <div className="settings-content">{children}</div>
      </main>
    </div>
  );
}

function useSave(onChange) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setErr(''); setBusy(true);
    try { const { server } = await fn(); onChange(server); return true; }
    catch (e) { setErr(e.message); return false; }
    finally { setBusy(false); }
  };
  return { err, busy, run };
}

function MoveButtons({ up, down, busy }) {
  return (
    <div className="upload-row">
      <button type="button" className="btn" disabled={!up || busy} onClick={up}>Move up</button>
      <button type="button" className="btn" disabled={!down || busy} onClick={down}>Move down</button>
    </div>
  );
}

function ConfirmDelete({ label, children, busy, onDelete, disabled }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="btn danger" disabled={disabled} onClick={() => setAsking(true)}><Icon name="trash" size={15} /> {label}</button>;
  return (
    <div>
      <p className="muted">{children}</p>
      <div className="upload-row">
        <button type="button" className="btn" onClick={() => setAsking(false)}>Keep it</button>
        <button type="button" className="btn primary danger-fill" disabled={busy} onClick={onDelete}>{label}</button>
      </div>
    </div>
  );
}

// Opened from the channel's right-click menu. Overview needs Manage channels, Permissions needs Manage roles.
export function ChannelSettings({ server, channel, me, onChange, onClose }) {
  const tabs = [can(server, me.id, 'manageChannels') && ['overview', 'Overview', 'hash'], can(server, me.id, 'manageRoles') && ['permissions', 'Permissions', 'shield']].filter(Boolean);
  const [picked, setTab] = useState(tabs[0]?.[0]);
  const [permsDirty, setPermsDirty] = useState(false);
  const tab = tabs.some(([id]) => id === picked) ? picked : tabs[0]?.[0];
  const go = async (id) => {
    if (id === tab) return;
    if (tab === 'permissions' && permsDirty && !(await askConfirm({ title: 'Discard your changes?', body: 'You have permission changes that are not saved yet.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true }))) return;
    setPermsDirty(false);
    setTab(id);
  };
  return (
    <SettingsPage title={`#${channel.name}`} label="Channel settings" tabs={tabs} tab={tab} setTab={go} dirty={permsDirty} onClose={onClose}>
      {tab === 'overview' && <Overview server={server} channel={channel} onChange={onChange} onClose={onClose} />}
      {tab === 'permissions' && <Permissions key={channel.id} server={server} channel={channel} me={me} onChange={onChange} onDirty={setPermsDirty} />}
    </SettingsPage>
  );
}

function Overview({ server, channel, onChange, onClose }) {
  const { err, busy, run } = useSave(onChange);
  const [name, setName] = useState(channel.name);
  const [picking, setPicking] = useState(false);
  const base = `/servers/${server.id}`;
  const lay = layoutOf(server);
  const catId = lay.chans.find((x) => x.id === channel.id)?.categoryId || null;
  const group = lay.chans.filter((x) => x.categoryId === catId);
  const i = group.findIndex((x) => x.id === channel.id);
  const move = (next) => run(() => saveLayout(api, server.id, next));
  const rename = (e) => { e.preventDefault(); if (name.trim()) run(() => api(`${base}/channels/${channel.id}`, { method: 'PATCH', body: { name } })); };
  const del = async () => { if (await run(() => api(`${base}/channels/${channel.id}`, { method: 'DELETE' }))) onClose(); };
  const setEmoji = (emoji) => { setPicking(false); run(() => api(`${base}/channels/${channel.id}`, { method: 'PATCH', body: { emoji } })); };
  const cats = server.categories || [];
  return (
    <>
      <h1>Overview</h1>
      <form onSubmit={rename}>
        <label>CHANNEL NAME</label>
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={busy || !name.trim() || name === channel.name}>Rename</button>
      </form>
      <label>EMOJI</label>
      <p className="muted small hint">Shows next to the channel name instead of the #.</p>
      <div className="upload-row">
        <span className="chan-emoji-now">{channel.emoji ? <UEmoji e={channel.emoji} /> : '#'}</span>
        <button type="button" className="btn" disabled={busy} onClick={() => setPicking(!picking)}>{channel.emoji ? 'Change emoji' : 'Add emoji'}</button>
        {channel.emoji && <button type="button" className="btn" disabled={busy} onClick={() => setEmoji('')}>Remove</button>}
      </div>
      {picking && <div className="chan-emoji-box"><EmojiPicker unicodeOnly onPick={setEmoji} /></div>}
      {cats.length > 0 && (
        <>
          <label>CATEGORY</label>
          <Select value={catId || ''} aria-label="Category" disabled={busy} onChange={(e) => move(moveChannel(lay, channel.id, e.target.value || null, null))}>
            <option value="">No category</option>
            {cats.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </Select>
        </>
      )}
      <label>POSITION</label>
      <MoveButtons busy={busy} up={i > 0 && (() => move(moveChannel(lay, channel.id, catId, group[i - 1].id)))}
        down={i < group.length - 1 && (() => move(moveChannel(lay, channel.id, catId, group[i + 2]?.id || null)))} />
      {err && <div className="error">{err}</div>}
      <label>DELETE</label>
      <ConfirmDelete label="Delete channel" busy={busy} onDelete={del}>This permanently deletes <b>#{channel.name}</b> with all its messages and files for everyone.</ConfirmDelete>
    </>
  );
}

const STATES = [['deny', 'close', 'Deny'], ['inherit', null, 'Default'], ['allow', 'check', 'Allow']];

function Permissions({ server, channel, me, onChange, onDirty }) {
  const { err, busy, run } = useSave(onChange);
  const [target, setTarget] = useState('everyone');
  const [draft, setDraft] = useState(null);
  useEffect(() => { onDirty(!!draft); }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const roles = server.roles || [];
  const role = roles.find((r) => r.id === target);
  const id = role ? role.id : 'everyone';
  const saved = channel.overwrites?.[id] || { allow: [], deny: [] };
  const value = draft || saved;
  const editable = id === 'everyone' || belowMe(server, me.id, id);
  const mine = channelPerms(server, channel, me.id);
  const owner = isOwner(server, me.id);
  const stateOf = (p) => (value.allow.includes(p) ? 'allow' : value.deny.includes(p) ? 'deny' : 'inherit');
  const set = (p, state) => {
    const without = (list) => list.filter((x) => x !== p);
    setDraft({ allow: state === 'allow' ? [...without(value.allow), p] : without(value.allow), deny: state === 'deny' ? [...without(value.deny), p] : without(value.deny) });
  };
  const pick = (next) => { setTarget(next); setDraft(null); };
  const save = async (body) => { if (await run(() => api(`/servers/${server.id}/channels/${channel.id}/permissions/${id}`, { method: 'PUT', body }))) setDraft(null); };
  const custom = (key) => !!channel.overwrites?.[key];

  return (
    <>
      <h1>Permissions</h1>
      <p className="muted small hint">To limit a channel to certain roles, deny View channel for @everyone, then allow it for those roles. The owner and administrators always have access.</p>
      <div className="chperm-targets">
        {[...roles, { id: 'everyone', name: '@everyone' }].map((r) => (
          <button type="button" key={r.id} className={'chperm-target' + (id === r.id ? ' on' : '')} aria-pressed={id === r.id} onClick={() => pick(r.id)}>
            <span className="role-dot" style={{ background: r.color || 'var(--muted)' }} />{r.name}{custom(r.id) && <span className="muted small">custom</span>}
          </button>
        ))}
      </div>
      {!editable && <p className="muted small hint">This role is at or above your own, so you can only look at it.</p>}
      <div className="perm-list">
        {channelPermsFor(channel).map((p) => (
          <div key={p.id} className="perm-row">
            <span className="perm-text"><b>{p.label}</b><span className="muted small">{p.desc}</span></span>
            <span className="chperm-states" role="radiogroup" aria-label={p.label}>
              {STATES.map(([state, icon, label]) => (
                <button type="button" role="radio" key={state} title={label} aria-label={label} aria-checked={stateOf(p.id) === state} className={state + (stateOf(p.id) === state ? ' on' : '')}
                  disabled={!editable || busy || (!owner && !mine.has(p.id))} onClick={() => set(p.id, state)}>{icon ? <Icon name={icon} size={14} /> : '/'}</button>
              ))}
            </span>
          </div>
        ))}
      </div>
      {err && <div className="error">{err}</div>}
      {editable && (
        <div className="settings-foot">
          <button type="button" className="btn" disabled={busy || !custom(id)} onClick={() => save({ allow: [], deny: [] })}>Reset to default</button>
          <button type="button" className="btn primary" disabled={busy || !draft} onClick={() => save(value)}>{busy ? 'Saving…' : 'Save permissions'}</button>
        </div>
      )}
    </>
  );
}

export function CategorySettings({ server, category, onChange, onClose }) {
  const { err, busy, run } = useSave(onChange);
  const [name, setName] = useState(category.name);
  const url = `/servers/${server.id}/categories/${category.id}`;
  const lay = layoutOf(server);
  const i = lay.cats.indexOf(category.id);
  const move = (next) => run(() => saveLayout(api, server.id, next));
  const rename = (e) => { e.preventDefault(); if (name.trim()) run(() => api(url, { method: 'PATCH', body: { name } })); };
  const del = async () => { if (await run(() => api(url, { method: 'DELETE' }))) onClose(); };
  return (
    <SettingsPage title={category.name} label="Category settings" tabs={[['overview', 'Overview', 'hash']]} tab="overview" setTab={() => {}} dirty={false} onClose={onClose}>
      <h1>Overview</h1>
      <form onSubmit={rename}>
        <label>CATEGORY NAME</label>
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={busy || !name.trim() || name === category.name}>Rename</button>
      </form>
      <label>POSITION</label>
      <MoveButtons busy={busy} up={i > 0 && (() => move(moveCategory(lay, category.id, lay.cats[i - 1])))}
        down={i < lay.cats.length - 1 && (() => move(moveCategory(lay, category.id, lay.cats[i + 2] || null)))} />
      {err && <div className="error">{err}</div>}
      <label>DELETE</label>
      <ConfirmDelete label="Delete category" busy={busy} onDelete={del}>Its channels are kept and move to the top of the list.</ConfirmDelete>
    </SettingsPage>
  );
}
