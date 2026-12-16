import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

export const FLOWDAY_LOCAL_FOLDER = 'Flowday';
export const FLOWDAY_LOCAL_BACKUP_FOLDER = `${FLOWDAY_LOCAL_FOLDER}/backups`;

let localFolderPromise;

function isNativeRuntime() {
  try { return typeof Capacitor?.isNativePlatform === 'function' && Capacitor.isNativePlatform(); } catch { return false; }
}

async function ensureDirectory(path) {
  try {
    await Filesystem.stat({ path, directory: Directory.Data });
    return;
  } catch { /* create it below */ }

  try {
    await Filesystem.mkdir({ path, directory: Directory.Data, recursive: true });
  } catch (error) {
    // Two app-startup calls may race to create the same directory. Confirm it exists
    // before treating the native folder as unavailable.
    try {
      await Filesystem.stat({ path, directory: Directory.Data });
    } catch {
      throw error;
    }
  }
}

export async function ensureFlowdayLocalFolder() {
  if (!isNativeRuntime()) {
    return {
      status: 'fallback',
      available: false,
      path: 'IndexedDB / browser storage',
      detail: 'Native folders are unavailable in this browser or preview; FlowDay uses local browser storage.',
    };
  }
  if (localFolderPromise) return localFolderPromise;

  localFolderPromise = (async () => {
    try {
      if (typeof Filesystem?.stat !== 'function' || typeof Filesystem?.mkdir !== 'function') {
        throw new Error('Native Filesystem is unavailable.');
      }
      await ensureDirectory(FLOWDAY_LOCAL_FOLDER);
      await ensureDirectory(FLOWDAY_LOCAL_BACKUP_FOLDER);
      return {
        status: 'granted',
        available: true,
        path: `App Data/${FLOWDAY_LOCAL_FOLDER}`,
        backupPath: `App Data/${FLOWDAY_LOCAL_BACKUP_FOLDER}`,
        detail: 'FlowDay’s private app folder is ready; no shared-storage permission is needed.',
      };
    } catch (error) {
      localFolderPromise = undefined;
      return {
        status: 'fallback',
        available: false,
        path: 'IndexedDB / app storage',
        detail: error?.message || 'The private app folder could not be created; FlowDay continues using local app storage.',
      };
    }
  })();

  return localFolderPromise;
}

export function resetLocalFolderCheckForTests() {
  localFolderPromise = undefined;
}
