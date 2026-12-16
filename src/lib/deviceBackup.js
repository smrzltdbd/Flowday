import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { BACKUP_HANDLE_RECORD, deleteRecord, persistState, readRecord, writeRecord } from './persistence.js';
import { ensureFlowdayLocalFolder, FLOWDAY_LOCAL_BACKUP_FOLDER } from './localFolder.js';
import { stripTaskEnd, todayStr, timeToMin } from './engine.js';

export const BACKUP_FOLDER = 'LifeRoutine_Data';
export const BACKUP_LATEST_FILE = 'LifeRoutine_Backup_Latest.json';
const WRITE_MODE = { mode: 'readwrite' };
let syncQueue = Promise.resolve();

const safePlatform = () => {
  try { return typeof Capacitor?.getPlatform === 'function' ? Capacitor.getPlatform() : 'web'; } catch { return 'web'; }
};
export const isNativePlatform = () => {
  try {
    if (typeof Capacitor?.isNativePlatform === 'function') return Capacitor.isNativePlatform();
    return ['android', 'ios'].includes(safePlatform());
  } catch { return ['android', 'ios'].includes(safePlatform()); }
};
export const nativePlatformName = safePlatform;
export const supportsDirectoryPicker = () => {
  try { return typeof globalThis.window?.showDirectoryPicker === 'function'; } catch { return false; }
};
export const supportsFilePicker = () => {
  try { return typeof globalThis.window?.showOpenFilePicker === 'function'; } catch { return false; }
};

const dateStamp = () => todayStr();
const json = (value) => JSON.stringify(value, null, 2);

export function createBackupBundle(state) {
  return {
    schemaVersion: 1,
    app: 'LifeRoutine / FlowDay',
    exportedAt: new Date().toISOString(),
    state: {
      profile: state.profile || null,
      metrics: state.metrics || null,
      routine: Array.isArray(state.routine) ? state.routine : [],
      tasks: Array.isArray(state.tasks) ? state.tasks.map(stripTaskEnd) : [],
      waterLog: state.waterLog || {},
      streak: state.streak || { count: 0, lastDate: null },
      missedItems: Array.isArray(state.missedItems) ? state.missedItems.map(stripTaskEnd) : [],
      missedDismissed: state.missedDismissed === true,
      expiredHealthDates: Array.isArray(state.expiredHealthDates) ? state.expiredHealthDates : [],
      settings: state.settings || {},
    },
  };
}

export function backupFileName(date = dateStamp()) {
  return `LifeRoutine_Backup_${date}.json`;
}

function groupTasksByDate(tasks = []) {
  return tasks.reduce((byDate, task) => {
    if (!task?.date) return byDate;
    (byDate[task.date] ||= []).push(task);
    return byDate;
  }, {});
}

export function createSplitDocuments(state) {
  const exportedAt = new Date().toISOString();
  const profileAndHealth = {
    schemaVersion: 1,
    exportedAt,
    profile: state.profile || null,
    healthMetrics: state.metrics || null,
    hydrationByDate: state.waterLog || {},
    baselineRoutine: Array.isArray(state.routine) ? state.routine : [],
  };
  const routinesByDate = groupTasksByDate(Array.isArray(state.tasks) ? state.tasks : []);
  Object.values(routinesByDate).forEach((items) => items.sort((a, b) => timeToMin(a.start || '00:00') - timeToMin(b.start || '00:00')));
  return {
    profileAndHealth,
    routinesByDate: {
      schemaVersion: 1,
      exportedAt,
      routinesByDate,
      completionHistory: Object.fromEntries(Object.entries(routinesByDate).map(([date, items]) => [date, items.filter((item) => item.done).map((item) => item.id)])),
      streak: state.streak || { count: 0, lastDate: null },
      missedItems: Array.isArray(state.missedItems) ? state.missedItems : [],
      missedDismissed: state.missedDismissed === true,
      expiredHealthDates: Array.isArray(state.expiredHealthDates) ? state.expiredHealthDates : [],
      settings: state.settings || {},
    },
  };
}

function enqueueSync(job) {
  const next = syncQueue.catch(() => {}).then(job);
  syncQueue = next.catch(() => {});
  return next;
}

async function writeNativeText(path, data, directory = Directory.Documents, baseFolder = BACKUP_FOLDER) {
  await Filesystem.writeFile({
    path: `${baseFolder}/${path}`,
    data,
    directory,
    encoding: Encoding.UTF8,
    recursive: true,
  });
}

async function writePrivateNativeBackup(state, folderStatus) {
  if (!folderStatus?.available) return { saved: false, path: folderStatus?.path || 'IndexedDB / app storage' };
  const { profileAndHealth, routinesByDate } = createSplitDocuments(state);
  const bundle = json(createBackupBundle(state));
  const datedFile = backupFileName();
  await writeNativeText('profile_and_health.json', json(profileAndHealth), Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER);
  await writeNativeText('routines_by_date.json', json(routinesByDate), Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER);
  await writeNativeText(BACKUP_LATEST_FILE, bundle, Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER);
  await writeNativeText(datedFile, bundle, Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER);
  return { saved: true, path: folderStatus.backupPath || `App Data/${FLOWDAY_LOCAL_BACKUP_FOLDER}`, fileName: datedFile };
}

export async function syncNativeBackupNow(state) {
  if (!isNativePlatform()) return { available: false, synced: false, localFolderSaved: false };

  // Private app storage is the automatic native backup target. It is available
  // without a broad shared-storage permission and works with Android scoped storage.
  const folderStatus = await ensureFlowdayLocalFolder();
  let localBackup = { saved: false, path: folderStatus.path };
  let localBackupError = null;
  try { localBackup = await writePrivateNativeBackup(state, folderStatus); } catch (error) { localBackupError = error; }
  const syncedAt = new Date().toISOString();
  const empty = !state.profile && !(state.tasks || []).length;

  return {
    available: true,
    synced: false,
    localFolderSaved: localBackup.saved,
    localPath: localBackup.path || folderStatus.path,
    localBackupError,
    permissionStatus: 'not-required',
    path: localBackup.path || folderStatus.path,
    syncedAt,
    empty,
  };
}

async function writeWritableFile(directoryHandle, fileName, contents) {
  const file = await directoryHandle.getFileHandle(fileName, { create: true });
  const writable = await file.createWritable();
  await writable.write(contents);
  await writable.close();
}

export async function requestBackupFolder() {
  if (!supportsDirectoryPicker()) throw new Error('This browser does not support background folder sync. Use Download Backup instead.');
  const selectedRoot = await window.showDirectoryPicker({ id: 'liferoutine-backup', mode: 'readwrite' });
  const handle = selectedRoot.name === BACKUP_FOLDER
    ? selectedRoot
    : await selectedRoot.getDirectoryHandle(BACKUP_FOLDER, { create: true });
  const permission = await handle.requestPermission(WRITE_MODE);
  if (permission !== 'granted') throw new Error('Write access to the selected folder was not granted.');
  await writeRecord(BACKUP_HANDLE_RECORD, handle);
  return handle;
}

export async function getBackupFolderHandle() {
  try { return await readRecord(BACKUP_HANDLE_RECORD); } catch { return null; }
}

export async function clearBackupFolderHandle() {
  try { await deleteRecord(BACKUP_HANDLE_RECORD); } catch { /* best effort */ }
}

async function syncPwaFolderBackup(state, requestPermission = false) {
  if (!state.settings?.autoBackup) return { available: supportsDirectoryPicker(), synced: false, skipped: true };
  const handle = await getBackupFolderHandle();
  if (!handle) return { available: supportsDirectoryPicker(), synced: false, needsFolder: true };
  if (typeof handle.queryPermission !== 'function') return { available: true, synced: false, needsPermission: true };
  let permission = await handle.queryPermission(WRITE_MODE);
  if (permission !== 'granted' && requestPermission && typeof handle.requestPermission === 'function') {
    permission = await handle.requestPermission(WRITE_MODE);
  }
  if (permission !== 'granted') return { available: true, synced: false, needsPermission: true, folderName: handle.name || 'LifeRoutine_Data' };
  const bundle = json(createBackupBundle(state));
  const datedFile = backupFileName();
  await writeWritableFile(handle, datedFile, bundle);
  await writeWritableFile(handle, BACKUP_LATEST_FILE, bundle);
  return { available: true, synced: true, path: handle.name || 'Selected backup folder', fileName: datedFile, syncedAt: new Date().toISOString() };
}

export async function persistAndSyncState(state, { requestFolderPermission = false } = {}) {
  // Establish the private FlowDay directory before any file mirror/export. A failure is
  // intentionally non-fatal: IndexedDB/localStorage remain the safe local fallback.
  const localFolder = await ensureFlowdayLocalFolder();
  // Commit the device-local store first; file mirroring is queued separately so a slow
  // filesystem write can never hold up the next IndexedDB/localStorage autosave.
  const local = await persistState(state);
  return enqueueSync(async () => {
    let native = { available: false, synced: false };
    let folder = { available: supportsDirectoryPicker(), synced: false, skipped: true };
    let nativeError = null, folderError = null;
    try { native = await syncNativeBackupNow(state); } catch (error) { nativeError = error; }
    if (!isNativePlatform()) {
      try { folder = await syncPwaFolderBackup(state, requestFolderPermission); } catch (error) { folderError = error; }
    }
    return { local, localFolder, native, folder, nativeError, folderError, syncedAt: new Date().toISOString() };
  });
}

export async function syncPwaBackupToHandle(state, handle) {
  const permission = await handle.queryPermission?.(WRITE_MODE);
  if (permission !== 'granted') {
    const requested = await handle.requestPermission?.(WRITE_MODE);
    if (requested !== 'granted') throw new Error('Folder write permission is not available.');
  }
  const bundle = json(createBackupBundle(state));
  const datedFile = backupFileName();
  await writeWritableFile(handle, datedFile, bundle);
  await writeWritableFile(handle, BACKUP_LATEST_FILE, bundle);
  return { fileName: datedFile, path: handle.name || 'Selected backup folder' };
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { throw new Error('That file is not valid LifeRoutine JSON.'); }
}

async function readNativeText(path, directory = Directory.Documents, baseFolder = BACKUP_FOLDER) {
  const result = await Filesystem.readFile({ path: `${baseFolder}/${path}`, directory, encoding: Encoding.UTF8 });
  if (typeof result.data === 'string') return result.data;
  if (typeof Blob !== 'undefined' && result.data instanceof Blob) return result.data.text();
  return String(result.data);
}

export async function readNativeBackup() {
  if (!isNativePlatform()) return null;
  // Prefer the permission-free private backup created automatically by FlowDay,
  // then read legacy/public Documents backups for backwards compatibility.
  try { return parseJson(await readNativeText(BACKUP_LATEST_FILE, Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER)); } catch { /* try legacy Documents */ }
  try { return parseJson(await readNativeText(BACKUP_LATEST_FILE)); } catch { /* old split-only backup; reconstruct below */ }
  try {
    let profileText, routinesText;
    try {
      [profileText, routinesText] = await Promise.all([
        readNativeText('profile_and_health.json', Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER),
        readNativeText('routines_by_date.json', Directory.Data, FLOWDAY_LOCAL_BACKUP_FOLDER),
      ]);
    } catch {
      [profileText, routinesText] = await Promise.all([
        readNativeText('profile_and_health.json'),
        readNativeText('routines_by_date.json'),
      ]);
    }
    const health = parseJson(profileText);
    const schedule = parseJson(routinesText);
    return {
      schemaVersion: 1,
      app: 'LifeRoutine / FlowDay',
      state: {
        profile: health.profile || null,
        metrics: health.healthMetrics || null,
        routine: health.baselineRoutine || [],
        tasks: Object.values(schedule.routinesByDate || {}).flat(),
        waterLog: health.hydrationByDate || {},
        streak: schedule.streak || { count: 0, lastDate: null },
        missedItems: Array.isArray(schedule.missedItems) ? schedule.missedItems : [],
        missedDismissed: schedule.missedDismissed === true,
        expiredHealthDates: Array.isArray(schedule.expiredHealthDates) ? schedule.expiredHealthDates : [],
        settings: schedule.settings || {},
      },
    };
  } catch {
    throw new Error(`No private Flowday backup or legacy Documents/${BACKUP_FOLDER} backup was found.`);
  }
}

export async function readBackupFromConnectedFolder() {
  const handle = await getBackupFolderHandle();
  if (!handle) return null;
  const permission = await handle.queryPermission?.(WRITE_MODE);
  if (permission !== 'granted') {
    const requested = await handle.requestPermission?.(WRITE_MODE);
    if (requested !== 'granted') throw new Error('Folder access was not granted.');
  }
  const fileHandle = await handle.getFileHandle(BACKUP_LATEST_FILE);
  return parseJson(await (await fileHandle.getFile()).text());
}

export async function restoreFromPickedFile() {
  if (supportsFilePicker()) {
    const [fileHandle] = await window.showOpenFilePicker({
      multiple: false,
      types: [{ description: 'LifeRoutine JSON backup', accept: { 'application/json': ['.json'] } }],
    });
    return parseJson(await (await fileHandle.getFile()).text());
  }
  return null; // caller may use a standard <input type="file"> fallback
}

export function normalizeRestoredState(input) {
  const root = input?.state && typeof input.state === 'object' ? input.state : input;
  if (!root || typeof root !== 'object') throw new Error('Backup data is empty or unreadable.');
  const grouped = root.routinesByDate || root.routines_by_date?.routinesByDate || null;
  const tasks = Array.isArray(root.tasks) ? root.tasks : grouped ? Object.values(grouped).flat() : null;
  if (!tasks) throw new Error('This file does not contain a LifeRoutine schedule.');
  const isValidTask = (task) => task && typeof task === 'object' && typeof task.title === 'string' && typeof task.date === 'string' && typeof task.start === 'string';
  const validTasks = tasks.filter(isValidTask).map((task) => stripTaskEnd({ priority: 'normal', done: false, kind: 'task', ...task }));
  const profile = root.profile && typeof root.profile === 'object' ? root.profile : null;
  if (profile && (typeof profile.age !== 'number' || typeof profile.heightCm !== 'number' || typeof profile.weightKg !== 'number')) {
    throw new Error('Backup profile data is incomplete.');
  }
  return {
    profile,
    metrics: root.metrics || root.healthMetrics || null,
    routine: Array.isArray(root.routine) ? root.routine : Array.isArray(root.baselineRoutine) ? root.baselineRoutine : [],
    tasks: validTasks,
    waterLog: root.waterLog || root.hydrationByDate || {},
    streak: root.streak || { count: 0, lastDate: null },
    missedItems: Array.isArray(root.missedItems) ? root.missedItems.map(stripTaskEnd) : [],
    missedDismissed: root.missedDismissed === true,
    expiredHealthDates: Array.isArray(root.expiredHealthDates) ? root.expiredHealthDates : [],
    settings: { notifications: false, ...(root.settings || {}), demo: false, autoBackup: false },
  };
}
