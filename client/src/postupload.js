import { api } from './api.js';
import { requireClean } from './nsfw.js';
import { flatten } from './overlay.js';

// A new post goes up in the background: the person is back on the feed while the pictures are sent. One post at a time.
// job: { text, tags, items: [{ key, file, layers, pic }], attach, song }. `pic` is filled in as each picture is uploaded, so a retry only sends what is missing.
// state: null, or { status: 'sending' | 'error' | 'done', percent, label, error, post, preview }.
let job = null;
let state = null;
let finished = null; // called with the post when it is up (the feed adds it on top)
const subs = new Set();

const set = (next) => { state = next ? { ...state, ...next } : null; for (const f of subs) f(state); };
export const uploadState = () => state;
export function onUploadChange(fn) { subs.add(fn); return () => subs.delete(fn); }
export const uploading = () => !!state && state.status === 'sending';

function putPicture(file, progress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', '/api/posts/image');
    x.setRequestHeader('Content-Type', file.type);
    x.setRequestHeader('X-Aduna-Safety', '1');
    x.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300 && d.image) resolve(d.image);
      else reject(new Error(d.error || 'Upload failed'));
    };
    x.onerror = () => reject(new Error('Upload failed. Check your connection'));
    x.send(file);
  });
}

async function run() {
  const n = job.items.length;
  try {
    for (let i = 0; i < n; i++) {
      const it = job.items[i];
      if (it.pic) continue;
      const of = n > 1 ? ` ${i + 1} of ${n}` : '';
      const at = (f) => Math.round(((i + f) / Math.max(1, n)) * 94);
      set({ status: 'sending', label: 'Checking picture' + of, percent: at(0), error: '' });
      const file = (await flatten(it.file, it.layers)) || it.file;
      await requireClean(file);
      set({ label: 'Uploading picture' + of });
      it.pic = await putPicture(file, (f) => set({ percent: at(f) }));
    }
    set({ label: 'Posting', percent: 97 });
    const { text, tags, attach, song } = job;
    const r = await api('/posts', { method: 'POST', body: { text, tags, images: job.items.map((x) => x.pic.id), attach: attach ? { kind: attach.kind, id: attach.id } : null, song: song ? { tid: song.tid, start: song.start, end: song.end } : null } });
    for (const it of job.items) if (it.preview) URL.revokeObjectURL(it.preview);
    job = null;
    set({ status: 'done', label: 'Posted', percent: 100, post: r.post, preview: '' });
    if (finished) finished(r.post);
  } catch (e) {
    set({ status: 'error', label: 'Your post did not go up', error: e.message || 'Upload failed' });
  }
}

// Starts a post. `done(post)` is called when it is up; the feed passes it so the post shows on top.
export function startPost(newJob, done) {
  if (uploading()) return false;
  job = newJob;
  finished = done || null;
  state = null;
  set({ status: 'sending', label: 'Starting', percent: 0, error: '', post: null, preview: newJob.items[0] ? newJob.items[0].preview : '' });
  run();
  return true;
}

export function retryPost(done) {
  if (!job || uploading()) return;
  if (done) finished = done;
  run();
}

// Gives up on a post that did not go up: pictures already on the server are removed.
export function discardPost() {
  if (job) for (const it of job.items) if (it.pic) api(`/posts/image/${it.pic.id}`, { method: 'DELETE' }).catch(() => {});
  if (job) for (const it of job.items) if (it.preview) URL.revokeObjectURL(it.preview);
  job = null;
  finished = null;
  set(null);
}

// The "Posted" bar goes away.
export function clearDone() {
  if (state && state.status === 'done') { job = null; set(null); }
}
