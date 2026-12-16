// Local-first persistence: IndexedDB is primary; localStorage remains a fast,
// backwards-compatible bootstrap and emergency fallback.
const DB_NAME = 'liferoutine-device-data';
const DB_VERSION = 1;
const STORE_NAME = 'records';
export const STATE_KEY = 'flowday-state-v1';
export const STATE_RECORD = 'app-state';
export const BACKUP_HANDLE_RECORD = 'phone-backup-directory-handle';
export const ALERT_AUDIO_RECORD = 'flowday-alert-audio-asset';
const ALERT_AUDIO_LOCAL_KEY = 'flowday-alert-audio-asset-v1';
const MAX_ALERT_AUDIO_BYTES = 10 * 1024 * 1024;
const LOCAL_AUDIO_FALLBACK_BYTES = 350 * 1024;
let dbPromise;

function openDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
    request.onblocked = () => reject(new Error('Local storage is busy in another tab.'));
  }).catch((error) => {
    dbPromise = undefined;
    throw error;
  });
  return dbPromise;
}

function transactionRequest(mode, action) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    let result;
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    try { result = action(store); } catch (error) { reject(error); return; }
    if (result && typeof result.then === 'function') {
      result.then(resolve, reject);
      return;
    }
    if (result && 'onsuccess' in result) {
      let value;
      result.onsuccess = () => { value = result.result; };
      result.onerror = () => reject(result.error || new Error('Local storage request failed.'));
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error || new Error('Local storage transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('Local storage transaction was aborted.'));
    } else {
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('Local storage transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('Local storage transaction was aborted.'));
    }
  }));
}

export function readRecord(key) {
  return transactionRequest('readonly', (store) => store.get(key));
}

export function writeRecord(key, value) {
  return transactionRequest('readwrite', (store) => store.put(value, key));
}

export function deleteRecord(key) {
  return transactionRequest('readwrite', (store) => store.delete(key));
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') { reject(new Error('This browser cannot read the selected audio file.')); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the selected audio file.'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl) {
  const match = String(dataUrl).match(/^data:([^,]*);base64,(.+)$/);
  if (!match || typeof atob === 'undefined' || typeof Blob === 'undefined') return null;
  const bytes = atob(match[2]);
  const array = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) array[index] = bytes.charCodeAt(index);
  const mimeType = match[1].split(';')[0] || 'audio/mpeg';
  return new Blob([array], { type: mimeType });
}

export async function saveAlertAudio(file) {
  if (!file || typeof file.size !== 'number') throw new Error('Choose an audio file first.');
  const supportedExtension = /\.(mp3|wav|ogg|oga|m4a|aac|flac|webm)$/i.test(file.name || '');
  if (!String(file.type || '').toLowerCase().startsWith('audio/') && !supportedExtension) {
    throw new Error('Choose an MP3, WAV, OGG, M4A, AAC, or other audio file.');
  }
  if (file.size <= 0 || file.size > MAX_ALERT_AUDIO_BYTES) throw new Error('Choose an audio file smaller than 10 MB.');
  const mimeType = file.type || 'audio/mpeg';
  const blob = file.type ? file : new Blob([file], { type: mimeType });
  const metadata = { id: 'device-audio', name: file.name || 'Device audio', mimeType, size: file.size, storage: 'indexeddb' };
  try {
    await writeRecord(ALERT_AUDIO_RECORD, { blob, name: metadata.name, mimeType, size: file.size, savedAt: Date.now() });
    try { localStorage.removeItem(ALERT_AUDIO_LOCAL_KEY); } catch { /* optional localStorage mirror */ }
    return metadata;
  } catch {
    if (file.size > LOCAL_AUDIO_FALLBACK_BYTES) throw new Error('IndexedDB is unavailable. Choose a smaller audio file (350 KB or less) for localStorage fallback.');
    const dataUrl = await readAsDataUrl(blob);
    try { localStorage.setItem(ALERT_AUDIO_LOCAL_KEY, dataUrl); }
    catch { throw new Error('Could not save this audio file on the device.'); }
    return { ...metadata, storage: 'localStorage' };
  }
}

export async function loadAlertAudio(metadata) {
  if (!metadata || metadata.id !== 'device-audio') return null;
  if (metadata.storage === 'indexeddb') {
    try {
      const record = await readRecord(ALERT_AUDIO_RECORD);
      if (record?.blob instanceof Blob) return record.blob;
    } catch { /* try the small-file localStorage fallback */ }
  }
  try {
    const dataUrl = localStorage.getItem(ALERT_AUDIO_LOCAL_KEY);
    return dataUrl ? dataUrlToBlob(dataUrl) : null;
  } catch { return null; }
}

export async function deleteAlertAudio() {
  try { await deleteRecord(ALERT_AUDIO_RECORD); } catch { /* best effort */ }
  try { localStorage.removeItem(ALERT_AUDIO_LOCAL_KEY); } catch { /* best effort */ }
}

export function readLegacyState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function loadPersistedState() {
  try {
    const state = await readRecord(STATE_RECORD);
    if (state && typeof state === 'object') return { state, source: 'IndexedDB' };
  } catch { /* use the legacy/localStorage mirror */ }
  return { state: readLegacyState(), source: 'localStorage' };
}

export async function persistState(state) {
  let localStorageSaved = false;
  let indexedDbSaved = false;
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
    localStorageSaved = true;
  } catch { /* IDB may still have room even when the localStorage quota is full. */ }
  try {
    await writeRecord(STATE_RECORD, state);
    indexedDbSaved = true;
  } catch { /* callers can surface localStorage-only status without losing the UI */ }
  return { localStorageSaved, indexedDbSaved };
}

export function supportsIndexedDB() {
  return typeof indexedDB !== 'undefined';
}
