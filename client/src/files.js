// Attachment helpers: upload (with progress), fetch + decrypt, and small formatting utilities.
import { encryptBytesFor, decryptBytesFrom, encryptBytesWithKey, decryptBytesWithKey } from './crypto.js';
import { STICKER_LABEL, stickerIdOf } from './stickers.js';
import { shrinkImage } from './imageShrink.js';
import { EXPLICIT_MSG, refuseExplicit, scanImage, settleType, sniffType } from './nsfw.js';

// The server only takes uploads and downloads from an app that runs the on-device check, and asks for this header to know it does.
// A tab opened before that change does not send it and gets 'update_required' back until it is reloaded.
const SAFETY = { 'X-Aduna-Safety': '1' };
const RELOAD_MSG = 'Aduna was updated. Reload the page or restart the app, then try again.';

// There is no per-file limit any more: what you can upload is your storage and the upload limit you may set in Storage. This is only the
// most the server takes in one request (server FILE_CEILING_MB, 1 GB by default), so a file past it is refused before it is read.
export const MAX_FILE = 1024 * 1024 * 1024;
export const MAX_FILE_LABEL = '1 GB';
// The server deletes attachments after FILE_DAYS days, or LARGE_FILE_DAYS for files over LARGE_FILE_BYTES (see server/index.js).
export const FILE_DAYS = 14;
export const LARGE_FILE_DAYS = 5;
export const LARGE_FILE_BYTES = 10 * 1024 * 1024;
export const keepDays = (size) => (size > LARGE_FILE_BYTES ? LARGE_FILE_DAYS : FILE_DAYS);
export const MAX_ATTACH = 4;
const INLINE = {
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'],
  video: ['video/mp4', 'video/webm'],
  audio: ['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/webm'],
};
export const kindOf = (type) => Object.keys(INLINE).find((k) => INLINE[k].includes(type)) || 'file';

// A voice message is an ordinary audio attachment named by the recorder: 'voice-message-<seconds>s.<ext>'. The server keeps only an
// attachment's id, name, size, type and w/h, so the name is what carries "this was recorded in the chat" (and its length) to every reader.
const VOICE_NAME = /^voice-message-(\d{1,4})s\.(webm|ogg|m4a)$/;
export const isVoice = (att) => !!att && kindOf(att.type) === 'audio' && VOICE_NAME.test(att.name || '');
export const voiceSecs = (att) => Number(VOICE_NAME.exec(att?.name || '')?.[1]) || 0;
export const voiceName = (secs, type) => `voice-message-${Math.max(1, Math.round(secs))}s.${type === 'audio/ogg' ? 'ogg' : type === 'audio/mp4' ? 'm4a' : 'webm'}`;

export const sizeLabel = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

// Only GIFs from the GIF service are ever loaded from a third party.
export const safeGif = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /^(media\d*|i)\.giphy\.com$/.test(x.hostname); } catch { return false; } };

// What a message looks like in a one-line preview (reply bars, delete dialog)
export const previewText = (m) => (/^wordle:1:/.test(m.content || '') ? 'Wordle result' : /^contexto:1:/.test(m.content || '') ? 'Contexto result' : /^puzzle:1:/.test(m.content || '') ? 'Chess puzzle result' : /^recap:1:/.test(m.content || '') ? 'Year in review' : /^post:1:/.test(m.content || '') ? 'Post' : stickerIdOf(m.content) ? STICKER_LABEL : m.content) || (m.poll ? 'Poll: ' + m.poll.question : '') || (m.wheel ? 'Wheel: ' + m.wheel.title : '') || (m.attachments?.length ? (m.attachments[0].gif ? 'GIF' : isVoice(m.attachments[0]) ? 'Voice message' : m.attachments[0].name || 'Attachment') : '');

async function imageSize(file) {
  if (!file.type.startsWith('image/')) return {};
  try { const b = await createImageBitmap(file); const r = { w: b.width, h: b.height }; b.close?.(); return r; } catch { return {}; }
}

// Set by the storage window: gets { needed, used, limit, fileName } and resolves true once the person made room, false if they backed out.
let storageFullHandler = null;
export const setStorageFullHandler = (fn) => { storageFullHandler = fn; };
// Set by the storage window: a Plus person's first upload asks "do you want a storage limit?"; resolves true once they answered, false if they backed out.
let plusLimitHandler = null;
export const setPlusLimitHandler = (fn) => { plusLimitHandler = fn; };
// The per-file upload limit the person set in Settings > Storage (bytes, 0 = none). Set by the storage dock, so a too-big file is refused before it is sent.
let ownUploadLimit = 0;
export const setOwnUploadLimit = (n) => { ownUploadLimit = Number(n) > 0 ? Number(n) : 0; };

// scope: { kind: 'channel', target: channelId } or { kind: 'dm', target: userId, privKey, theirPublic }
//        or { kind: 'group', target: groupId, key, epoch } (key = the current epoch's AES key; the epoch is stored in the attachment)
export async function uploadFile(file, scope, onProgress) {
  file = await shrinkImage(file); // photos are compressed before anything else (imageShrink.js), so they also count smaller against the size limit
  await refuseExplicit(file); // looks at the bytes, not the name: pictures and videos are checked, anything else passes
  const type = settleType(file.type, await sniffType(file));
  if (file.size > MAX_FILE) throw new Error(`${file.name} is larger than ${MAX_FILE_LABEL}`);
  if (ownUploadLimit && file.size > ownUploadLimit) throw new Error(`${file.name} is over your upload limit of ${sizeLabel(ownUploadLimit)}. You can change it in Settings > Storage.`);
  if (!file.size) throw new Error(`${file.name} is empty`);
  let body = await file.arrayBuffer();
  if (scope.kind === 'dm') body = await encryptBytesFor(scope.privKey, scope.theirPublic, body);
  else if (scope.kind === 'group') body = await encryptBytesWithKey(scope.key, body);
  const send = () => new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/files?kind=${scope.kind}&target=${encodeURIComponent(scope.target)}&mime=${encodeURIComponent(type.toLowerCase())}&ext=${encodeURIComponent((String(file.name || '').match(/\.([a-z0-9]{1,10})$/i) || [])[1] || '')}&name=${encodeURIComponent(String(file.name || '').slice(-120))}`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('X-Aduna-Safety', SAFETY['X-Aduna-Safety']);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let d = {}; try { d = JSON.parse(x.responseText); } catch {}
      x.status >= 200 && x.status < 300 && d.id ? resolve(d.id) : reject(Object.assign(new Error(d.error || 'Upload failed'), { code: d.code, needed: d.needed, used: d.used, limit: d.limit, readOnly: d.readOnly, freeLimitMB: d.freeLimitMB, canUpgrade: d.canUpgrade, selfSet: d.selfSet }));
    };
    x.onerror = () => reject(new Error('Upload failed'));
    x.send(body);
  });
  // A storage plan that is full: the app (Storage.jsx) opens the cleanup window; when the person freed enough room, send again.
  let id;
  for (;;) {
    try { id = await send(); break; }
    catch (e) {
      if (e.code === 'plus_limit_needed' && plusLimitHandler) {
        if (!(await plusLimitHandler())) throw new Error('The file was not sent. Choose a storage limit (or no limit) to start uploading with Plus');
        continue;
      }
      if (e.code !== 'storage_full' || !storageFullHandler) throw e;
      if (!(await storageFullHandler({ needed: e.needed, used: e.used, limit: e.limit, fileName: file.name, readOnly: e.readOnly, freeLimitMB: e.freeLimitMB, canUpgrade: e.canUpgrade, selfSet: e.selfSet }))) throw new Error(e.readOnly ? 'Attachments are read-only until you free up space or get Plus, so the file was not sent' : e.selfSet ? 'You reached the storage limit you set, so the file was not sent' : 'Your storage is full, so the file was not sent');
    }
  }
  return { id, name: file.name || 'file', type, size: file.size, ...(scope.kind === 'group' ? { epoch: scope.epoch } : {}), ...(await imageSize(file)) };
}

export const discardUpload = (id) => fetch('/api/files/' + id, { method: 'DELETE' }).catch(() => {});

// Fetch an attachment as a Blob (decrypting DM and group files). Cached per file id.
// `dm` is { privKey, theirPublic } for a DM, { group: { keyFor(epoch) } } for a group (keyFor may be async and returns the epoch's AES key), or null.
const cache = new Map();
export function loadBlob(att, dm) {
  if (!cache.has(att.id)) {
    cache.set(att.id, (async () => {
      const res = await fetch('/api/files/' + att.id, { headers: SAFETY });
      if (res.status === 404) throw Object.assign(new Error('This file has expired'), { expired: true }); // removed by the cleanup
      if (res.status === 426) throw Object.assign(new Error(RELOAD_MSG), { code: 'update_required' });
      if (!res.ok) throw new Error('Could not load file');
      let buf = await res.arrayBuffer();
      if (dm?.group) {
        const key = await dm.group.keyFor(att.epoch);
        if (!key) throw new Error('You do not have the key for this file');
        buf = await decryptBytesWithKey(key, buf);
      } else if (dm) buf = await decryptBytesFrom(dm.privKey, dm.theirPublic, buf);
      return new Blob([buf], { type: att.type });
    })().catch((e) => { cache.delete(att.id); throw e; }));
  }
  return cache.get(att.id);
}

// The file plus what the on-device check made of it ('ok', 'blur', 'block' or 'unknown', see nsfw.js). The check goes by the bytes, so a file
// that says it is something else is still looked at; only pictures and videos are checked.
export async function loadChecked(att, dm) {
  const blob = await loadBlob(att, dm);
  return { blob, verdict: await scanImage(blob) };
}

export async function saveAttachment(att, dm) {
  const blob = await loadBlob(att, dm);
  if ((await scanImage(blob)) === 'block') throw new Error(EXPLICIT_MSG); // a renamed picture or video is not saved to the device either
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = att.name || 'file';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
