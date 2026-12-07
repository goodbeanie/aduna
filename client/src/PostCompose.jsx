import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Icon } from './ui.jsx';
import { askConfirm } from './Dialogs.jsx';
import { MAX_PICS } from './PostPics.jsx';
import SongPicker from './SongPicker.jsx';
import TrackSection, { PREVIEW_SECS } from './TrackSection.jsx';
import PicTextEditor from './PicTextEditor.jsx';
import { flatten, hasText } from './overlay.js';
import './postcompose.css';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024; // LIMITS.imageBytes in server/posts.js
const MAX_VIDEO_BYTES = 64 * 1024 * 1024; // LIMITS.maxInput in server/postvideo.js
const MAX_VIDEO_SECONDS = 30; // LIMITS.maxSeconds in server/postvideo.js
const MAX_TEXT = 2000;
const MAX_TAGS = 10; // LIMITS.tags in server/posts.js

// How long a video is, read by the browser. 0 when it cannot say (the server checks again, and it is the one that refuses a long video for good).
function videoSeconds(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const done = (n) => { v.removeAttribute('src'); v.load(); resolve(n); };
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    v.src = url;
  });
}

const cleanTag = (s) => s.trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase().slice(0, 40);

// The new post page. Pressing Post hands everything to onPost(job) (see postupload.js), which sends it in the background while the person is back on the feed.
// onPost returns false when it could not take the post (one is still going up); then this page stays.
export default function PostCompose({ me, servers, onBack, onPost }) {
  const [text, setText] = useState('');
  const [items, setItems] = useState([]); // the pictures in the order they will show: { key, file, preview, shown, layers, rev, shownRev }
  const [video, setVideo] = useState(null); // or one video instead of pictures: { file, preview, seconds }
  const [tags, setTags] = useState([]);
  const [tagText, setTagText] = useState('');
  const [attach, setAttach] = useState(null);
  const [picker, setPicker] = useState(false);
  const [shop, setShop] = useState(null);
  const [song, setSong] = useState(null); // { tid, title, artist, art, preview }
  const [songSearch, setSongSearch] = useState(false);
  const [section, setSection] = useState({ start: 0, end: PREVIEW_SECS });
  const [sectionOpen, setSectionOpen] = useState(false);
  const [editing, setEditing] = useState(null); // the index of the picture the text editor opens on
  const [err, setErr] = useState('');
  const input = useRef(null);
  const videoInput = useRef(null);
  const area = useRef(null);
  const tagInput = useRef(null);
  const keySeq = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const videoRef = useRef(video);
  videoRef.current = video;
  const handed = useRef(false); // the originals now belong to the upload

  useEffect(() => () => {
    for (const i of itemsRef.current) { if (i.shown) URL.revokeObjectURL(i.shown); if (!handed.current) URL.revokeObjectURL(i.preview); }
    if (videoRef.current && !handed.current) URL.revokeObjectURL(videoRef.current.preview);
  }, []);
  useEffect(() => { // the box grows with what is typed
    const t = area.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 280) + 'px';
  }, [text]);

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
    if (take.length) setItems((l) => [...l, ...take.map((f) => ({ key: ++keySeq.current, file: f, preview: URL.createObjectURL(f), shown: '', layers: [], rev: 0, shownRev: 0 }))]);
  }
  function drop(item) {
    URL.revokeObjectURL(item.preview);
    if (item.shown) URL.revokeObjectURL(item.shown);
    setItems((l) => l.filter((x) => x.key !== item.key));
    setErr('');
  }
  async function chooseVideo(e) { // one video of at most 30 seconds, instead of pictures
    const f = (e.target.files || [])[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('video/')) return setErr('Choose a video file');
    if (f.size > MAX_VIDEO_BYTES) return setErr(`That video is too big (max ${MAX_VIDEO_BYTES / 1024 / 1024} MB)`);
    const url = URL.createObjectURL(f);
    const seconds = await videoSeconds(url);
    if (seconds > MAX_VIDEO_SECONDS + 0.6) { URL.revokeObjectURL(url); return setErr(`Videos can be ${MAX_VIDEO_SECONDS} seconds at most`); }
    if (videoRef.current) URL.revokeObjectURL(videoRef.current.preview);
    setVideo({ file: f, preview: url, seconds });
    setErr('');
  }
  function dropVideo() {
    if (video) URL.revokeObjectURL(video.preview);
    setVideo(null);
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
  const setLayers = (key, layers) => setItems((l) => l.map((x) => (x.key === key ? { ...x, layers, rev: x.rev + 1 } : x)));
  async function closeEditor() { // the thumbnails show the text that was added
    setEditing(null);
    for (const it of itemsRef.current) {
      if (it.rev === it.shownRev) continue;
      let url = '';
      try { const f = await flatten(it.file, it.layers, 640, 0.8); url = f ? URL.createObjectURL(f) : ''; } catch { /* the plain picture shows */ }
      setItems((l) => l.map((x) => {
        if (x.key !== it.key) return x;
        if (x.shown) URL.revokeObjectURL(x.shown);
        return { ...x, shown: url, shownRev: it.rev };
      }));
    }
  }

  function addTags(raw) {
    const fresh = String(raw).split(/[\s,#]+/).map(cleanTag).filter(Boolean);
    if (!fresh.length) return;
    setTags((cur) => [...cur, ...fresh.filter((t, i) => !cur.includes(t) && fresh.indexOf(t) === i)].slice(0, MAX_TAGS));
  }
  function tagKey(e) {
    if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
      if (tagText.trim()) { e.preventDefault(); addTags(tagText); setTagText(''); } else if (e.key === 'Enter') e.preventDefault();
    } else if (e.key === 'Backspace' && !tagText) setTags((cur) => cur.slice(0, -1));
  }
  function tagChange(e) {
    const v = e.target.value;
    if (/[\s,]/.test(v)) { addTags(v); setTagText(''); } else setTagText(v.replace(/^#+/, ''));
  }

  async function openPicker() {
    setPicker(!picker);
    if (!shop) api('/credits').then((r) => setShop(r.shop || [])).catch(() => setShop([]));
  }
  function pickSong(track) {
    setSong(track); setSongSearch(false); setSectionOpen(false); setSection({ start: 0, end: PREVIEW_SECS }); setErr('');
  }
  const sectionWhole = section.start <= 0.05 && section.end >= PREVIEW_SECS - 0.05;
  const dirty = !!(text.trim() || items.length || video || song || attach || tags.length || tagText.trim());
  const ready = !!(text.trim() || items.length > 0 || video || song);

  async function back() {
    if (dirty && !(await askConfirm({ title: 'Discard this post?', body: 'What you wrote and the pictures or video you picked will be lost.', confirmLabel: 'Discard', danger: true }))) return;
    onBack();
  }
  function submit() {
    const pending = tagText.trim() ? [...tags, ...String(tagText).split(/[\s,#]+/).map(cleanTag).filter(Boolean)] : tags;
    const job = {
      text,
      tags: [...new Set(pending)].slice(0, MAX_TAGS),
      items: items.map((x) => ({ key: x.key, file: x.file, layers: hasText(x.layers) ? x.layers.filter((l) => String(l.text || '').trim()) : [], preview: x.preview, pic: null })),
      video: video ? { file: video.file, preview: video.preview, vid: null } : null,
      attach: attach ? { kind: attach.kind, id: attach.id } : null,
      song: song ? { tid: song.tid, start: section.start, end: section.end } : null,
    };
    if (onPost(job) === false) { setErr('Your last post is still going up. Wait for it to finish first.'); return; }
    handed.current = true;
  }

  const nearLimit = text.length > MAX_TEXT * 0.8;
  return (
    <section className="chat posts pgl cmp-page">
      <header className="chat-head cmp-head">
        <button type="button" className="icon-btn pgl-back" title="Back" aria-label="Back to posts" onClick={back}><Icon name="back" size={22} /></button>
        <h3>New post</h3>
        <button type="button" className="btn primary cmp-post" disabled={!ready} onClick={submit}>Post</button>
      </header>
      <div className="pst-body">
        <div className="pst-layout">
          <div className="pst-col">
            <div className="pst-composer cmp">
              <Avatar user={me} size={40} />
              <div className="pst-composer-main">
                <textarea ref={area} rows={2} autoFocus maxLength={MAX_TEXT} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a caption. Use @names to tag people." aria-label="Caption" />
                {nearLimit && <span className="pst-count" aria-live="polite">{MAX_TEXT - text.length} left</span>}
                {items.length > 0 && (
                  <div className="pst-thumbs" role="list" aria-label="Pictures in this post">
                    {items.map((it, k) => (
                      <div key={it.key} className="pst-thumb" role="listitem">
                        <img src={it.shown || it.preview} alt={`Picture ${k + 1}`} draggable="false" />
                        <button type="button" className="icon-btn pst-thumb-x" title="Remove picture" aria-label={`Remove picture ${k + 1}`} onClick={() => drop(it)}><Icon name="close" size={14} /></button>
                        <button type="button" className={'cmp-aa' + (hasText(it.layers) ? ' has' : '')} title="Add text" aria-label={`Add text to picture ${k + 1}`} onClick={() => setEditing(k)}>Aa</button>
                        {items.length > 1 && (
                          <span className="pst-thumb-move">
                            <button type="button" title="Move earlier" aria-label={`Move picture ${k + 1} earlier`} disabled={k === 0} onClick={() => move(it, -1)}><Icon name="back" size={14} /></button>
                            <span className="pst-thumb-n" aria-hidden="true">{k + 1}</span>
                            <button type="button" className="flip-x" title="Move later" aria-label={`Move picture ${k + 1} later`} disabled={k === items.length - 1} onClick={() => move(it, 1)}><Icon name="back" size={14} /></button>
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {video && (
                  <div className="pst-vid" aria-label="Video in this post">
                    <video src={video.preview} controls playsInline muted preload="metadata" />
                    <button type="button" className="icon-btn pst-thumb-x" title="Remove video" aria-label="Remove video" onClick={dropVideo}><Icon name="close" size={14} /></button>
                    {video.seconds > 0 && <span className="pst-vid-len">{Math.round(video.seconds)}s</span>}
                  </div>
                )}
                <div className="cmp-field">
                  <label htmlFor="cmp-tags">Tags</label>
                  <div className="cmp-tags" onClick={() => tagInput.current && tagInput.current.focus()}>
                    {tags.map((t) => (
                      <span key={t} className="cmp-tag">#{t}<button type="button" title={`Remove ${t}`} aria-label={`Remove tag ${t}`} onClick={() => setTags((cur) => cur.filter((x) => x !== t))}><Icon name="close" size={11} /></button></span>
                    ))}
                    <input id="cmp-tags" ref={tagInput} value={tagText} disabled={tags.length >= MAX_TAGS} maxLength={42} enterKeyHint="done" autoCapitalize="none" autoCorrect="off"
                      placeholder={tags.length ? '' : 'Add a tag and press Enter'} onChange={tagChange} onKeyDown={tagKey} onBlur={() => { if (tagText.trim()) { addTags(tagText); setTagText(''); } }} />
                  </div>
                  <span className="muted small">Tags help people find your post. They don’t show in your caption. {tags.length}/{MAX_TAGS}</span>
                </div>
                {attach && <div className="pst-chip"><Icon name={attach.kind === 'server' ? 'users' : 'bag'} size={14} /> {attach.label}<button className="icon-btn" title="Remove" aria-label="Remove attachment" onClick={() => setAttach(null)}><Icon name="close" size={13} /></button></div>}
                {song && (
                  <div className="pst-song-edit">
                    <div className="song-edit">
                      <span className="sp-cover">{song.art ? <img src={song.art} alt="" draggable={false} /> : <Icon name="music" size={18} />}</span>
                      <span className="sp-meta"><b>{song.title}</b><span>{song.artist}{sectionWhole ? ' · 30 second preview' : ` · plays ${section.start.toFixed(1)}s to ${section.end.toFixed(1)}s`}</span></span>
                      <button type="button" className="btn" aria-expanded={sectionOpen} onClick={() => setSectionOpen(!sectionOpen)}>Pick part</button>
                      <button type="button" className="btn" onClick={() => setSongSearch(true)}>Change</button>
                      <button type="button" className="btn ghost" onClick={() => { setSong(null); setSongSearch(false); setSectionOpen(false); }}>Remove</button>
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
                  <input ref={videoInput} type="file" accept="video/*" hidden onChange={chooseVideo} />
                  <button type="button" className="pst-tool" disabled={items.length >= MAX_PICS || !!video} title={video ? 'A post has pictures or a video, not both' : items.length >= MAX_PICS ? `Up to ${MAX_PICS} pictures` : 'Add pictures'} onClick={() => input.current.click()}><Icon name="camera" size={18} /> {items.length ? `Pictures ${items.length}/${MAX_PICS}` : 'Picture'}</button>
                  <button type="button" className="pst-tool" disabled={items.length > 0} title={items.length ? 'A post has pictures or a video, not both' : `Add a video (${MAX_VIDEO_SECONDS} seconds at most)`} onClick={() => videoInput.current.click()}><Icon name="video" size={18} /> {video ? 'Video 1/1' : 'Video'}</button>
                  {items.length > 0 && <button type="button" className="pst-tool" title="Add text to a picture" onClick={() => setEditing(0)}><b className="cmp-aa-ic">Aa</b> Add text</button>}
                  <button type="button" className="pst-tool" onClick={openPicker} aria-expanded={picker}><Icon name="link" size={18} /> Attach</button>
                  <button type="button" className="pst-tool" onClick={() => setSongSearch(!songSearch)} aria-expanded={songSearch} title="Add a song (30 second preview)"><Icon name="music" size={18} /> {song ? 'Song 1/1' : 'Music'}</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {editing !== null && items.length > 0 && <PicTextEditor items={items} start={editing} onChange={setLayers} onClose={closeEditor} />}
    </section>
  );
}
