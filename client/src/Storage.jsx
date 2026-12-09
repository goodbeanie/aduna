import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon, Modal } from './ui.jsx';
import { askConfirm, toast } from './Dialogs.jsx';
import { homeCountry } from './region.js';
import Plans, { perksFor } from './Plans.jsx';
import { setStorageFullHandler, setPlusLimitHandler, setOwnUploadLimit, sizeLabel } from './files.js';

// The storage plan: a usage bar above the profile bar, the plan window, the cleanup window (when a plan's 10 GB is full) and the checkout.
// The server decides everything (server/storage.js); this only draws it.

const GB = 1024 ** 3;
const fmt = (n) => (n >= GB ? (n / GB).toFixed(n >= 10 * GB ? 0 : 1) + ' GB' : sizeLabel(n));
// width of a usage bar in %: a small amount (10 MB of 10 GB) would round to 0 and the bar would look empty, so any use shows at least a sliver
const fillPct = (used, limit) => (!limit || !used ? 0 : Math.min(100, Math.max(2, (used / limit) * 100)));
// the same share as text: "<1%", "4.2%", "57%". Never "0%" while something is stored.
const pctLabel = (used, limit) => {
  if (!limit || !used) return '0%';
  const v = Math.min(100, (used / limit) * 100);
  return v < 1 ? '<1%' : v < 10 ? v.toFixed(1) + '%' : Math.round(v) + '%';
};
const day = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const WHERE = { dm: 'Private message', group: 'Group chat', channel: 'Server channel', other: 'Unsent upload' };
// icon and label for a file in the list: photo, video, audio, otherwise its extension (ZIP, HTML, ...)
const CODE_EXT = new Set(['html', 'htm', 'js', 'ts', 'css', 'json', 'xml', 'py', 'java', 'c', 'cpp', 'cs', 'php', 'sh', 'bat', 'lua', 'rb', 'go', 'rs']);
function typeInfo(f) {
  if (f.kind === 'photo') return { icon: 'camera', label: 'Photo' };
  if (f.kind === 'video') return { icon: 'video', label: 'Video' };
  if (f.kind === 'audio') return { icon: 'music', label: 'Audio' };
  const ext = String(f.ext || f.kind || '').toLowerCase();
  if (ext) return { icon: CODE_EXT.has(ext) ? 'code' : 'file', label: ext.toUpperCase() };
  return { icon: 'file', label: 'File' };
}

// Stripe sends the buyer back to /app?storage=paid&session_id=cs_...; read it once, when the app starts.
const RETURN = (() => {
  try { const p = new URLSearchParams(location.search); return p.get('storage') ? { kind: p.get('storage'), id: p.get('session_id') } : null; }
  catch { return null; }
})();
let returnUsed = false;

// The window that lists your files, oldest first. With `needed` (a full plan) the oldest are ticked until that much is freed, and Delete
// stays off until enough is ticked; you can tick more. Without it, it is just a file manager.
function CleanupModal({ needed = 0, fileName, limitMB = 0, readOnly = false, onUpgrade, plusBytes = 0, onDone, onCancel }) {
  const [files, setFiles] = useState(null);
  const [pick, setPick] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false;
    api('/storage/files?needed=' + needed).then((r) => { if (!dead) { setFiles(r.files); setPick(new Set(r.suggest)); } }).catch((e) => { if (!dead) setErr(e.message); });
    return () => { dead = true; };
  }, [needed]);
  const sum = useMemo(() => (files || []).filter((f) => pick.has(f.id)).reduce((t, f) => t + f.size, 0), [files, pick]);
  const enough = sum >= needed && pick.size > 0;
  const toggle = (id) => setPick((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function remove() {
    setBusy(true); setErr('');
    try { await api('/storage/delete', { method: 'POST', body: { ids: [...pick] } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={needed ? (readOnly ? 'Attachments are read-only' : limitMB ? 'Your free storage is full' : 'Your storage is full') : 'Your files'} onClose={onCancel} wide>
      {needed > 0 && readOnly && <p className="st-note">The free storage limit is now {limitMB} MB and you are over it. You cannot add attachments until you free up {fmt(needed)}{fileName ? <> for <b>{fileName}</b></> : ''}. Delete some old files{onUpgrade ? `, or get ${fmt(plusBytes)} of your own with Plus` : ''}. The oldest files are ticked. Older files could be removed to make room for others.</p>}
      {needed > 0 && !readOnly && <p className="st-note">{fileName ? <b>{fileName}</b> : 'This file'} needs {fmt(needed)} more room. The oldest files are ticked. Tick more if you like, then delete to send it.{onUpgrade ? ` Or get ${fmt(plusBytes)} of your own with Plus.` : ''}</p>}
      {err && <p className="error-text">{err}</p>}
      {!files && !err && <p className="muted small">Loading your files…</p>}
      {files && files.length === 0 && <p className="muted small">You have no stored files.</p>}
      {files && files.length > 0 && (
        <ul className="st-list" aria-label="Your files, oldest first">
          {files.map((f) => {
            const t = typeInfo(f);
            return (
              <li key={f.id}>
                <label className={'st-row keep-case' + (pick.has(f.id) ? ' on' : '')}>
                  <input type="checkbox" checked={pick.has(f.id)} onChange={() => toggle(f.id)} />
                  <span className="st-ico"><Icon name={t.icon} size={18} /></span>
                  <span className="st-main">
                    <span className="st-name">{f.name || t.label}</span>
                    <span className="st-sub">{WHERE[f.where] || 'File'} · {day(f.createdAt)}</span>
                  </span>
                  <span className="st-type">{t.label}</span>
                  <b className="st-size">{fmt(f.size)}</b>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="st-actions">
        <span className="muted small">{pick.size ? `${pick.size} selected · ${fmt(sum)}` : 'Nothing selected'}{needed > 0 && !enough && pick.size > 0 ? ` · ${fmt(needed - sum)} more needed` : ''}</span>
        <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        {onUpgrade && <button className="btn" onClick={onUpgrade} disabled={busy}><Icon name="bag" size={14} /> Get {fmt(plusBytes)}</button>}
        <button className="btn primary" onClick={remove} disabled={busy || !enough}><Icon name="trash" size={14} /> {busy ? 'Deleting…' : 'Delete selected'}</button>
      </div>
    </Modal>
  );
}

// Plus: the plan's 10 GB always applies. An upload limit of your own is optional (a smaller number than the plan).
// `requireChange`: the Save button stays off until the choice differs from what is saved (the Storage window); the "do you want a limit?" question leaves it on.
function LimitForm({ current, onSave, busy, saveLabel = 'Save', max = 10, requireChange = false }) {
  const [mode, setMode] = useState(current ? 'set' : 'none');
  const [gb, setGb] = useState(current ? String(Math.round((current / GB) * 10) / 10) : String(Math.min(5, max)));
  const n = Number(gb);
  const valid = mode === 'none' || (Number.isFinite(n) && n >= 1 && n <= max);
  const changed = mode === 'none' ? !!current : !current || Math.round(n * 10) !== Math.round((current / GB) * 10);
  return (
    <div className="st-limit" role="radiogroup" aria-label="Upload limit">
      <label className={'st-row st-radio keep-case' + (mode === 'none' ? ' on' : '')}>
        <input type="radio" name="plus-limit" checked={mode === 'none'} onChange={() => setMode('none')} />
        <span className="st-main"><span className="st-name">No upload limit</span><span className="st-sub">Upload up to the full {max} GB of your plan.</span></span>
      </label>
      <label className={'st-row st-radio keep-case' + (mode === 'set' ? ' on' : '')}>
        <input type="radio" name="plus-limit" checked={mode === 'set'} onChange={() => setMode('set')} />
        <span className="st-main"><span className="st-name">Set an upload limit</span><span className="st-sub">Uploads stop when you reach it. You can change it any time.</span></span>
        {mode === 'set' && (
          <span className="st-gb">
            <input type="number" min="1" max={max} step="1" value={gb} onChange={(e) => setGb(e.target.value)} aria-label={`Upload limit in GB, 1 to ${max}`} aria-invalid={!valid} />
            <span>GB</span>
          </span>
        )}
      </label>
      {mode === 'set' && !valid && <p className="st-hint">Enter a number from 1 to {max}.</p>}
      <button className="btn primary" onClick={() => onSave(mode === 'none' ? null : n)} disabled={busy || !valid || (requireChange && !changed)}>{saveLabel}</button>
    </div>
  );
}

function PlanModal({ s, onClose, onSubscribe, onBilling, onCancelPlan, busy }) {
  const pct = s.limit ? Math.min(100, Math.round((s.used / s.limit) * 100)) : 0;
  const own = s.plans ? s.plans.find((p) => p.rank === s.planId) : null; // the plan they have, which may be Spark (no storage, so s.plan is Plus)
  return (
    <Modal title="Storage" onClose={onClose}>
      {s.subscriber ? (
        <>
          <div className="st-stat"><b>{fmt(s.used)}</b><span>of {fmt(s.limit)} used</span></div>
          <div className="st-track big" role="progressbar" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <i className={pct >= 95 ? 'full' : pct >= 80 ? 'warn' : ''} style={{ width: fillPct(s.used, s.limit) + '%' }} />
            {s.uploadLimit > 0 && s.uploadLimit < s.limit && <b className="st-mark" title={`Upload limit: ${fmt(s.uploadLimit)}`} style={{ left: Math.min(99, (s.uploadLimit / s.limit) * 100) + '%' }} />}
          </div>
          <div className="st-scale">
            <span>{pctLabel(s.used, s.limit)} used</span>
            <span>{s.uploadLimit > 0 && s.uploadLimit < s.limit ? `Upload limit ${fmt(s.uploadLimit)}` : `${fmt(Math.max(0, s.limit - s.used))} free`}</span>
          </div>
          <p className="st-note">{s.lifetime ? 'Aduna Plus is on for this account for good.' : s.renews ? `Renews around ${day(s.paidThrough)} for $${((s.currency === 'cad' ? s.plan.cadCents : s.plan.cents) / 100).toFixed(2)}${s.currency === 'cad' ? ' CAD' : ''}.` : `Your plan ends on ${day(s.paidThrough)}. Your files are kept for 14 days after that.`} Your files stay yours and never get cleared to make room for anyone else.</p>
          <p className="st-head">Included with {s.plan.name}</p>
          <ul className="st-perks st-included">{perksFor(s.plan).map((p) => <li key={p}>{p}</li>)}</ul>
        </>
      ) : (
        <>
          {s.freeLimit ? (
            <>
              <div className="st-stat"><b>{fmt(s.used)}</b><span>of {fmt(s.freeLimit)} free storage used</span></div>
              <div className="st-track big" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((s.used / s.freeLimit) * 100))}><i className={s.readOnly || s.used >= s.freeLimit * 0.95 ? 'full' : s.used >= s.freeLimit * 0.8 ? 'warn' : ''} style={{ width: fillPct(s.used, s.freeLimit) + '%' }} /></div>
              {s.readOnly && <p className="st-note"><b>Attachments are read-only.</b> The free limit is now {fmt(s.freeLimit)} and you are over it. You can still see and download your files, but you cannot add more until you delete some files or get {fmt(s.plan.bytes)} of your own. Older files could be removed to make room for others.</p>}
              <p className="st-note"><b>Heads up:</b> free storage is limited per person ({fmt(s.freeLimit)} right now) and old files expire after a while. The limit follows how many people support Aduna, so it can go down or up. Older files could be removed to make room, so download anything you want to keep, or get {fmt(s.plan.bytes)} of your own so nothing is ever removed.</p>
            </>
          ) : (
            <>
              <div className="st-stat"><b>{fmt(s.used)}</b><span>stored</span></div>
              <p className="st-note">Free storage is shared by everyone. When it fills up, the oldest files are removed to make room, and old files expire after a while.</p>
            </>
          )}
          {s.planId === 'spark' && own && <p className="st-note">{s.renews ? `You have Aduna Spark. It renews around ${day(s.paidThrough)} for $${((s.currency === 'cad' ? own.cadCents : own.cents) / 100).toFixed(2)}${s.currency === 'cad' ? ' CAD' : ''}.` : `You have Aduna Spark until ${day(s.paidThrough)}.`}</p>}
          <Plans storage={s} country={s.regions ? homeCountry(s.regions.countries) : 'US'} busy={busy} onGet={onSubscribe} />
          {s.status === 'ended' && <p className="st-note">Your last plan ended{s.paidThrough ? ' on ' + day(s.paidThrough) : ''}. Files are kept for 14 days after that, then the normal clean-up applies again.</p>}
        </>
      )}
      <p className="st-note muted small">Your files, messages, profile and upload limit are in Settings &rsaquo; Storage.</p>
      <div className="st-actions">
        {s.planId && !s.paused && <a className="btn" href="/payments">Payments</a>}
        {s.planId && !s.lifetime && s.status !== 'none' && <button className="btn" onClick={onBilling} disabled={busy}>Billing</button>}
        {s.renews && <button className="btn danger-btn" onClick={onCancelPlan} disabled={busy}>Cancel plan</button>}
        <button className="btn primary" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

// `storage` and `setStorage` live in App.jsx (it also listens for the 'storage:update' socket event).
export function StorageDock({ storage, setStorage }) {
  const [modal, setModal] = useState(null);        // 'plan' | 'files' | null
  const [full, setFull] = useState(null);          // { needed, fileName, resolve } while an upload waits for room
  const [busy, setBusy] = useState(false);
  const fullRef = useRef(null); fullRef.current = full;
  const [ask, setAsk] = useState(null);            // { resolve } while a Plus person's first upload waits for "do you want a limit?"
  const askRef = useRef(null); askRef.current = ask;

  const reload = useCallback(() => api('/storage').then(setStorage).catch(() => {}), [setStorage]);
  useEffect(() => {
    const open = (e) => { const d = e.detail || {}; if (d.plan) subscribeRef.current(d.plan); else setModal('plan'); };
    window.addEventListener('aduna:plus', open);
    return () => window.removeEventListener('aduna:plus', open);
  }, []);
  useEffect(() => { reload(); const f = () => reload(); window.addEventListener('focus', f); return () => window.removeEventListener('focus', f); }, [reload]);
  useEffect(() => { setOwnUploadLimit(storage ? storage.uploadLimit : 0); }, [storage]); // the per-file limit, so a too-big file is refused before it is sent

  // an upload that does not fit asks for the cleanup window and waits for the answer
  useEffect(() => {
    setStorageFullHandler((info) => new Promise((resolve) => { fullRef.current?.resolve(false); setFull({ ...info, resolve }); }));
    setPlusLimitHandler(() => new Promise((resolve) => { askRef.current?.resolve(false); setAsk({ resolve }); }));
    return () => { setStorageFullHandler(null); setPlusLimitHandler(null); };
  }, []);

  async function saveLimit(gb, afterAsk = false) {
    setBusy(true);
    try {
      setStorage(await api('/storage/limit', { method: 'POST', body: { gb } }));
      toast(gb === null ? 'Upload limit removed. You can use all of your plan.' : `Upload limit set to ${gb} GB.`);
      if (afterAsk) { askRef.current?.resolve(true); setAsk(null); }
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  // every free person is warned about their limit: once when the app opens, and again whenever the limit changes
  const warnedLimit = useRef(null);
  useEffect(() => {
    if (!storage || storage.subscriber || !storage.freeLimit || warnedLimit.current === storage.freeLimit) return;
    const first = warnedLimit.current === null;
    warnedLimit.current = storage.freeLimit;
    toast(`Free storage ${first ? 'is' : 'is now'} ${fmt(storage.freeLimit)} per person.${storage.readOnly ? ' You are over it, so attachments are read-only.' : ''} Older files could be removed to make room, so keep a copy of anything important.`);
  }, [storage]);

  // back from Stripe: the server asks Stripe whether the plan is on (it never believes the browser)
  useEffect(() => {
    if (!RETURN || returnUsed) return;
    returnUsed = true;
    try { history.replaceState(null, '', '/app'); } catch { /* ignore */ }
    if (RETURN.kind === 'cancelled') { toast('Checkout cancelled. You were not charged.'); return; }
    if (RETURN.kind !== 'paid' || !RETURN.id) return;
    toast('Confirming your plan with Stripe…');
    let tries = 0;
    const ask = () => api('/storage/confirm', { method: 'POST', body: { sessionId: RETURN.id } }).then((r) => {
      setStorage(r);
      if (r.status === 'active') toast('Your storage plan is on. Thank you!');
      else if (r.status === 'pending' && ++tries < 8) setTimeout(ask, 4000);
      else if (r.status === 'pending') toast('Stripe is still processing it. Your plan turns on as soon as it clears.');
      else toast('The plan did not start. If you were charged, contact support.', 'error');
    }).catch((e) => toast(e.message, 'error'));
    ask();
  }, [setStorage]);

  async function subscribe(plan = 'plus') {
    setBusy(true);
    try { const { url } = await api('/storage/subscribe', { method: 'POST', body: { plan, country: storage.regions ? homeCountry(storage.regions.countries) : 'US' } }); window.location.assign(url); }
    catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  const subscribeRef = useRef(null); subscribeRef.current = subscribe;
  async function cancelPlan() {
    if (!(await askConfirm({ title: 'Cancel plan', body: storage.planId === 'spark' ? 'You keep Spark until the month you paid for ends.' : 'You keep the plan until the month you paid for ends. After that your files are kept for 14 more days.', confirmLabel: 'Cancel plan' }))) return;
    setBusy(true);
    try { setStorage(await api('/storage/cancel', { method: 'POST' })); toast('Your plan will not renew.'); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  // Stripe's own page for changing the card or cancelling
  async function billing() {
    setBusy(true);
    try { const { url } = await api('/storage/portal', { method: 'POST' }); window.location.assign(url); }
    catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  const finishFull = (ok) => { full?.resolve(ok); setFull(null); reload(); };

  if (!storage) return null;
  const s = storage;
  const pct = s.limit ? Math.min(100, Math.round((s.used / s.limit) * 100)) : 0;

  const freePct = s.freeLimit ? Math.min(100, Math.round((s.used / s.freeLimit) * 100)) : 0;

  return (
    <>
      <button className="storage-bar" onClick={() => setModal('plan')} title={s.subscriber ? (s.limit ? `${fmt(s.used)} of ${fmt(s.limit)} used` : `${fmt(s.used)} stored, no limit`) : s.freeLimit ? `${fmt(s.used)} of ${fmt(s.freeLimit)} free storage used` : 'Storage'} aria-label={s.subscriber ? (s.limit ? `Storage: ${fmt(s.used)} of ${fmt(s.limit)} used` : `Storage: ${fmt(s.used)} stored, no limit`) : s.freeLimit ? `Storage: ${fmt(s.used)} of ${fmt(s.freeLimit)} used${s.readOnly ? ', attachments are read-only' : ''}. Get more room` : `Storage: ${fmt(s.used)} stored. Get more room`}>
        <span className="st-top">
          <span className="st-label"><Icon name="bag" size={13} /> {s.subscriber ? (s.limit ? `${fmt(s.used)} of ${fmt(s.limit)}` : `${fmt(s.used)} stored`) : s.freeLimit ? `${fmt(s.used)} of ${fmt(s.freeLimit)}` : `${fmt(s.used)} stored`}</span>
          {!s.subscriber && <span className="st-up">{s.readOnly ? 'Read-only' : `Get ${fmt(s.plan.bytes)}`}</span>}
        </span>
        {s.subscriber && s.limit && <span className="st-track"><i className={pct >= 95 ? 'full' : pct >= 80 ? 'warn' : ''} style={{ width: fillPct(s.used, s.limit) + '%' }} /></span>}
        {!s.subscriber && s.freeLimit && <span className="st-track"><i className={s.readOnly || freePct >= 95 ? 'full' : freePct >= 80 ? 'warn' : ''} style={{ width: fillPct(s.used, s.freeLimit) + '%' }} /></span>}
      </button>
      {modal === 'plan' && <PlanModal s={s} busy={busy} onClose={() => setModal(null)} onSubscribe={(plan) => { setModal(null); subscribe(plan); }} onBilling={billing} onCancelPlan={cancelPlan} />}
      {ask && (
        <Modal title="Do you want a storage limit?" onClose={() => { ask.resolve(false); setAsk(null); }}>
          <p className="st-note">With Plus your files are never removed. You can keep uploading with no limit, or set one yourself so uploads stop at a size you choose. You can change this any time in Storage.</p>
          <LimitForm current={null} onSave={(gb) => saveLimit(gb, true)} busy={busy} saveLabel="Save and upload" />
        </Modal>
      )}
      {full && <CleanupModal needed={full.needed} fileName={full.fileName} limitMB={full.freeLimitMB || 0} readOnly={!!full.readOnly} plusBytes={s.plan.bytes}
        onUpgrade={full.canUpgrade && s.purchases ? () => { finishFull(false); subscribe(); } : null}
        onDone={() => finishFull(true)} onCancel={() => finishFull(false)} />}
    </>
  );
}

const CATEGORIES = [
  { id: 'files', label: 'Files', icon: 'file', note: 'Photos, videos and other attachments you sent' },
  { id: 'messages', label: 'Messages', icon: 'message', note: 'Everything you wrote in servers, groups and DMs' },
  { id: 'profile', label: 'Profile', icon: 'user', note: 'Profile picture, banner, song, username, display name, bio and the rest of your profile' },
  { id: 'postMedia', label: 'Posts', icon: 'video', note: 'The part of each post picture or video over 2 MB' },
];

// The file manager inside Settings > Storage: all your files, oldest first, tick some and delete them.
function FileManager({ onChanged }) {
  const [files, setFiles] = useState(null);
  const [pick, setPick] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => api('/storage/files').then((r) => { setFiles(r.files); setPick(new Set()); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const sum = useMemo(() => (files || []).filter((f) => pick.has(f.id)).reduce((t, f) => t + f.size, 0), [files, pick]);
  const toggle = (id) => setPick((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function remove() {
    if (!(await askConfirm({ title: 'Delete files', body: `Delete ${pick.size} file${pick.size === 1 ? '' : 's'}? Messages that held them will show them as expired.`, confirmLabel: 'Delete' }))) return;
    setBusy(true); setErr('');
    try { await api('/storage/delete', { method: 'POST', body: { ids: [...pick] } }); toast('Files deleted.'); await load(); onChanged?.(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="st-section">
      <p className="st-head">File manager</p>
      {err && <p className="error-text">{err}</p>}
      {!files && !err && <p className="muted small">Loading your files…</p>}
      {files && files.length === 0 && <p className="muted small">You have no stored files.</p>}
      {files && files.length > 0 && (
        <>
          <ul className="st-list" aria-label="Your files, oldest first">
            {files.map((f) => {
              const t = typeInfo(f);
              return (
                <li key={f.id}>
                  <label className={'st-row keep-case' + (pick.has(f.id) ? ' on' : '')}>
                    <input type="checkbox" checked={pick.has(f.id)} onChange={() => toggle(f.id)} />
                    <span className="st-ico"><Icon name={t.icon} size={18} /></span>
                    <span className="st-main">
                      <span className="st-name">{f.name || t.label}</span>
                      <span className="st-sub">{WHERE[f.where] || 'File'} · {day(f.createdAt)}</span>
                    </span>
                    <span className="st-type">{t.label}</span>
                    <b className="st-size">{fmt(f.size)}</b>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="st-actions">
            <span className="muted small">{pick.size ? `${pick.size} selected · ${fmt(sum)}` : 'Nothing selected'}</span>
            <button className="btn" onClick={() => setPick(pick.size === files.length ? new Set() : new Set(files.map((f) => f.id)))} disabled={busy}>{pick.size === files.length ? 'Select none' : 'Select all'}</button>
            <button className="btn primary" onClick={remove} disabled={busy || !pick.size}><Icon name="trash" size={14} /> {busy ? 'Deleting…' : 'Delete selected'}</button>
          </div>
        </>
      )}
    </div>
  );
}

// An upload limit of your own, for everyone (free or Plus): the biggest a single file can be. None = a file can be any size (your storage still counts).
function UploadLimit({ s, onSaved }) {
  const MB = 1024 ** 2;
  const maxMB = Math.floor((s.uploadLimitMax || GB) / MB);
  const cur = s.uploadLimit || 0;
  const [mode, setMode] = useState(cur ? 'set' : 'none');
  const [unit, setUnit] = useState(cur >= GB ? 'GB' : 'MB');
  const [val, setVal] = useState(cur ? String(Math.round((cur / (cur >= GB ? GB : MB)) * 10) / 10) : '500');
  const [busy, setBusy] = useState(false);
  const mb = Number(val) * (unit === 'GB' ? 1024 : 1);
  const valid = mode === 'none' || (Number.isFinite(mb) && mb >= 1 && mb <= maxMB);
  const changed = mode === 'none' ? !!cur : !cur || Math.round(mb) !== Math.round(cur / MB);
  async function save() {
    setBusy(true);
    try {
      const r = await api('/storage/limit', { method: 'POST', body: { mb: mode === 'none' ? null : Math.round(mb) } });
      toast(mode === 'none' ? 'Upload limit removed.' : `Upload limit set to ${fmt(Math.round(mb) * MB)}.`);
      onSaved?.(r);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  return (
    <div className="st-section">
      <p className="st-head">Upload limit <span>(optional)</span></p>
      <div className="st-limit" role="radiogroup" aria-label="Upload limit">
        <label className={'st-row st-radio keep-case' + (mode === 'none' ? ' on' : '')}>
          <input type="radio" name="own-limit" checked={mode === 'none'} onChange={() => setMode('none')} />
          <span className="st-main"><span className="st-name">No upload limit</span><span className="st-sub">A file can be any size. Only your storage counts.</span></span>
        </label>
        <label className={'st-row st-radio keep-case' + (mode === 'set' ? ' on' : '')}>
          <input type="radio" name="own-limit" checked={mode === 'set'} onChange={() => setMode('set')} />
          <span className="st-main"><span className="st-name">Set an upload limit</span><span className="st-sub">Each file can be at most this big. A bigger file is refused. You can change it any time.</span></span>
          {mode === 'set' && (
            <span className="st-gb">
              <input type="number" min="1" step="1" value={val} onChange={(e) => setVal(e.target.value)} aria-label="Upload limit" aria-invalid={!valid} />
              <select className="st-unit" value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Unit"><option>MB</option><option>GB</option></select>
            </span>
          )}
        </label>
        {mode === 'set' && !valid && <p className="st-hint">Enter a size from 1 MB to {fmt(maxMB * MB)}.</p>}
        <button className="btn primary" onClick={save} disabled={busy || !valid || !changed}>Save</button>
      </div>
    </div>
  );
}

// Auto-remove, for everyone and OFF by default (nobody needs it): your own messages and/or files older than a time you pick are removed for you.
function AutoRemove({ s, onSaved }) {
  const days = s.autoRemoveDays || [1, 7, 30, 90, 180, 365];
  const cur = s.autoRemove;
  const label = (d) => (d === 1 ? '1 day' : d === 7 ? '1 week' : d === 30 ? '1 month' : d === 90 ? '3 months' : d === 180 ? '6 months' : d === 365 ? '1 year' : d + ' days');
  const [on, setOn] = useState(!!cur);
  const [n, setN] = useState(cur ? cur.days : 30);
  const [msgs, setMsgs] = useState(cur ? cur.messages : true);
  const [files, setFiles] = useState(cur ? cur.files : true);
  const [busy, setBusy] = useState(false);
  const valid = !on || msgs || files;
  const changed = on ? !cur || cur.days !== n || cur.messages !== msgs || cur.files !== files : !!cur;
  async function save() {
    if (on && !(await askConfirm({ title: 'Turn on auto-remove', body: `Your own ${msgs && files ? 'messages and files' : msgs ? 'messages' : 'files'} older than ${label(n)} will be deleted automatically, including ones that are already that old. Other people\u2019s messages stay. This cannot be undone.`, confirmLabel: 'Turn on' }))) return;
    setBusy(true);
    try {
      const r = await api('/storage/auto-remove', { method: 'POST', body: on ? { days: n, messages: msgs, files, confirm: true } : { days: null } });
      toast(on ? `Auto-remove is on: older than ${label(n)}.` : 'Auto-remove is off.');
      onSaved?.(r);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  return (
    <div className="st-section">
      <p className="st-head">Auto-remove <span>(optional)</span></p>
      <div className="st-limit" role="radiogroup" aria-label="Auto-remove">
        <label className={'st-row st-radio keep-case' + (!on ? ' on' : '')}>
          <input type="radio" name="auto-remove" checked={!on} onChange={() => setOn(false)} />
          <span className="st-main"><span className="st-name">Off</span><span className="st-sub">Nothing is removed unless you delete it yourself.</span></span>
        </label>
        <label className={'st-row st-radio keep-case' + (on ? ' on' : '')}>
          <input type="radio" name="auto-remove" checked={on} onChange={() => setOn(true)} />
          <span className="st-main"><span className="st-name">Remove old items automatically</span><span className="st-sub">Your own messages and files older than the time you pick are deleted for you.</span></span>
          {on && (
            <span className="st-gb">
              <select className="st-unit" value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="Older than">{days.map((d) => <option key={d} value={d}>{label(d)}</option>)}</select>
            </span>
          )}
        </label>
        {on && (
          <>
            <label className="st-row keep-case"><input type="checkbox" checked={msgs} onChange={(e) => setMsgs(e.target.checked)} /><span className="st-main"><span className="st-name">Messages</span></span></label>
            <label className="st-row keep-case"><input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /><span className="st-main"><span className="st-name">Files</span></span></label>
            {!valid && <p className="st-hint">Pick messages, files or both.</p>}
          </>
        )}
        <button className="btn primary" onClick={save} disabled={busy || !valid || !changed}>Save</button>
      </div>
    </div>
  );
}

// Settings > Storage > Messages: every message you wrote, with its date, where it is and the chat type. Sort by any of the three, and filter to
// one chat type: Delete then removes exactly the messages of that filter (all of them, also the ones past the first rows drawn here).
const MSG_KINDS = [['channel', 'Channel', 'Channels'], ['announcements', 'Announcement', 'Announcements'], ['dm', 'DM', 'DMs'], ['group', 'Group', 'Groups']];
const KIND_LABEL = Object.fromEntries(MSG_KINDS.map(([k, one]) => [k, one]));
const KIND_ORDER = Object.fromEntries(MSG_KINDS.map(([k], i) => [k, i]));
const SHOW_STEP = 200;
const when = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown date');

function MessageList({ onCleared }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [kind, setKind] = useState('all');
  const [sort, setSort] = useState({ key: 'date', dir: -1 }); // newest first
  const [shown, setShown] = useState(SHOW_STEP);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api('/storage/messages').then((r) => { setData(r); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setShown(SHOW_STEP); }, [kind, sort]);

  const rows = useMemo(() => {
    if (!data) return [];
    const list = data.rows.map(([id, at, p]) => ({ id, at, kind: data.places[p].kind, where: data.places[p].name }))
      .filter((r) => kind === 'all' || r.kind === kind);
    const { key, dir } = sort;
    const by = key === 'where' ? (a, b) => a.where.localeCompare(b.where, undefined, { sensitivity: 'base' })
      : key === 'type' ? (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
      : () => 0;
    return list.sort((a, b) => by(a, b) * dir || (b.at - a.at) * (key === 'date' ? -dir : 1)); // ties: newest first
  }, [data, kind, sort]);

  const count = !data ? 0 : kind === 'all' ? data.total : data.counts[kind] || 0;
  const header = (key, label) => (
    <button type="button" className={'st-msort' + (sort.key === key ? ' on' : '')} aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}
      onClick={() => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === 'date' ? -1 : 1 }))}>
      {label}{sort.key === key && <span aria-hidden="true">{sort.dir < 0 ? ' ↓' : ' ↑'}</span>}
    </button>
  );

  async function remove() {
    const what = kind === 'all' ? 'every message you wrote in servers, groups and DMs' : `every message you wrote in ${MSG_KINDS.find(([k]) => k === kind)[2].toLowerCase()}`;
    if (!(await askConfirm({ title: 'Delete messages', body: `This deletes ${what} (${count.toLocaleString()} message${count === 1 ? '' : 's'}) and the files attached to them. Other people\u2019s messages stay. This cannot be undone.`, confirmLabel: 'Delete' }))) return;
    setBusy(true);
    try {
      const r = await api('/storage/clear-messages', { method: 'POST', body: { confirm: true, ...(kind === 'all' ? {} : { kinds: [kind] }) } });
      toast(`${r.removed.toLocaleString()} message${r.removed === 1 ? '' : 's'} deleted.`);
      onCleared?.(r);
      await load();
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  return (
    <div className="st-section">
      <p className="st-head">Your messages{data ? <span> · {data.total.toLocaleString()}</span> : null}</p>
      {err && <p className="error-text">{err}</p>}
      {!data && !err && <p className="muted small">Loading your messages…</p>}
      {data && data.total === 0 && <p className="muted small">You have not written any messages.</p>}
      {data && data.total > 0 && (
        <>
          <div className="st-mfilters" role="group" aria-label="Chat type">
            <button type="button" className={'st-mchip' + (kind === 'all' ? ' on' : '')} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>All <span>{data.total.toLocaleString()}</span></button>
            {MSG_KINDS.map(([k, , many]) => data.counts[k] > 0 && (
              <button key={k} type="button" className={'st-mchip' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>{many} <span>{data.counts[k].toLocaleString()}</span></button>
            ))}
          </div>
          <div className="st-mtable">
            <div className="st-mrow st-mhead">{header('date', 'Date')}{header('where', 'Where')}{header('type', 'Type')}</div>
            <ul className="st-list st-mlist" aria-label="Your messages">
              {rows.slice(0, shown).map((r) => (
                <li key={r.id} className="st-mrow">
                  <span className="st-mdate">{when(r.at)}</span>
                  <span className="st-mwhere" title={r.where}>{r.where}</span>
                  <span><span className="st-type">{KIND_LABEL[r.kind]}</span></span>
                </li>
              ))}
            </ul>
          </div>
          {rows.length > shown && <button type="button" className="btn st-more" onClick={() => setShown((n) => n + SHOW_STEP)}>Show more ({(rows.length - shown).toLocaleString()} left)</button>}
          {data.rows.length < data.total && <p className="muted small">The newest {data.rows.length.toLocaleString()} are listed. Delete still removes all {count.toLocaleString()}.</p>}
          <div className="st-actions">
            <span className="muted small">{kind === 'all' ? 'Delete removes all of your messages.' : `Delete removes only your ${MSG_KINDS.find(([k]) => k === kind)[2].toLowerCase()} messages.`}</span>
            <button className="btn danger-btn" onClick={remove} disabled={busy || !count}><Icon name="trash" size={14} /> {busy ? 'Deleting…' : kind === 'all' ? `Delete all ${count.toLocaleString()}` : `Delete ${count.toLocaleString()} ${MSG_KINDS.find(([k]) => k === kind)[2].toLowerCase()}`}</button>
          </div>
        </>
      )}
    </div>
  );
}

// Settings > Storage: the same usage as the bar, split by what took the room, plus your messages, the file manager and your upload limit.
// Each kind is a shade of the accent colour (see 18-storage.css).
export function StorageSettings({ storage }) {
  const [s, setS] = useState(storage);
  const [err, setErr] = useState('');
  useEffect(() => { if (storage) setS(storage); }, [storage]);
  const refresh = useCallback(() => api('/storage').then(setS).catch((e) => setErr(e.message)), []);
  useEffect(() => { refresh(); }, [refresh]);
  if (!s) return err ? <p className="error-text">{err}</p> : <p className="muted small">Loading…</p>;
  const b = s.breakdown || { files: s.used, messages: 0, messageCount: 0, profile: 0 };
  const limit = s.subscriber ? s.limit : s.freeLimit;
  const scale = limit || s.used || 1; // with no limit the bar shows how the used part is shared out
  const pct = limit ? Math.min(100, Math.round((s.used / limit) * 100)) : 0;
  const tone = s.readOnly || pct >= 95 ? 'full' : pct >= 80 ? 'warn' : '';
  return (
    <>
      <div className="st-stat"><b>{fmt(s.used)}</b><span>{limit ? `of ${fmt(limit)} used` : 'stored'}</span></div>
      <div className={'st-track big st-split ' + tone} role="img" aria-label={`Storage: ${fmt(s.used)}${limit ? ' of ' + fmt(limit) : ''}`}>
        {CATEGORIES.map((c) => b[c.id] > 0 && <i key={c.id} className={'st-seg st-' + c.id} title={`${c.label}: ${fmt(b[c.id])}`} style={{ width: Math.max(0.6, (b[c.id] / scale) * 100) + '%' }} />)}
      </div>
      <div className="st-scale">
        <span>{limit ? `${pctLabel(s.used, limit)} used` : 'No limit'}</span>
        <span>{limit ? `${fmt(Math.max(0, limit - s.used))} free` : ''}</span>
      </div>
      <ul className="st-cats" aria-label="What is using your storage">
        {CATEGORIES.map((c) => (
          <li key={c.id} className="st-cat">
            <span className={'st-swatch st-' + c.id} aria-hidden="true"><Icon name={c.icon} size={16} /></span>
            <span className="st-main">
              <span className="st-name">{c.label}</span>
              <span className="st-sub">{c.id === 'messages' ? `${(b.messageCount || 0).toLocaleString()} message${b.messageCount === 1 ? '' : 's'} · ` : ''}{c.note}</span>
            </span>
            <b className="st-size">{fmt(b[c.id] || 0)}</b>
          </li>
        ))}
      </ul>
      <p className="st-note">Messages are never removed to make room. They stay until you delete them, or until your own auto-remove time if you turn it on. Attachments are the only thing that can be cleared{s.subscriber ? '.' : ', and on free storage old ones can expire.'}</p>
      {!s.subscriber && s.purchases && <div className="st-actions"><button className="btn" onClick={() => window.dispatchEvent(new CustomEvent('aduna:plus'))}><Icon name="bag" size={14} /> Get {fmt(s.plan.bytes)}</button></div>}
      <UploadLimit key={s.uploadLimit || 'none'} s={s} onSaved={setS} />
      <AutoRemove key={s.autoRemove ? `${s.autoRemove.days}-${s.autoRemove.messages}-${s.autoRemove.files}` : 'off'} s={s} onSaved={setS} />
      <MessageList onCleared={setS} />
      <FileManager onChanged={refresh} />
    </>
  );
}
