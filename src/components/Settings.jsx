import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import ProfileSheet from './ProfileSheet.jsx';
import OfficeWakeUpSetup from './OfficeWakeUpSetup.jsx';
import PermissionsSetup from './PermissionsSetup.jsx';
import RingtoneSettings from './RingtoneSettings.jsx';
import WorkweekSetup from './WorkweekSetup.jsx';
import OfficeWorkRhythmSetup from './OfficeWorkRhythmSetup.jsx';
import { todayStr } from '../lib/engine.js';
import {
  BACKUP_FOLDER, backupFileName, createBackupBundle, getBackupFolderHandle,
  isNativePlatform, nativePlatformName, readBackupFromConnectedFolder, readNativeBackup,
  requestBackupFolder, restoreFromPickedFile, supportsDirectoryPicker,
  syncPwaBackupToHandle,
} from '../lib/deviceBackup.js';
import { FLOWDAY_LOCAL_FOLDER, ensureFlowdayLocalFolder } from '../lib/localFolder.js';
import { openAndroidAppSettings } from '../lib/nativeSettings.js';
import { scheduleTestAlert, scheduleTestConfirmAlert } from '../lib/notifications.js';
import { ACCENT_THEMES, DEFAULT_ACCENT_THEME } from '../lib/theme.js';

function SwitchRow({ icon, title, detail, value, onChange, disabled = false }) {
  return <div className={`setting-row ${disabled ? 'setting-disabled' : ''}`}>
    <span className="setting-icon"><Icon name={icon} size={18} /></span>
    <span className="setting-copy"><b>{title}</b><small>{detail}</small></span>
    <button className={`switch ${value ? 'on' : ''}`} role="switch" aria-checked={value} aria-label={title} disabled={disabled} onClick={() => onChange(!value)} />
  </div>;
}

function humanDate(status) {
  if (status?.native?.localFolderSaved && !status?.native?.synced) return 'Autosaved in Flowday’s private app folder';
  if (!status?.native?.synced && !status?.folder?.synced && (status?.local?.indexedDbSaved || status?.local?.localStorageSaved)) return 'Autosaved on this device';
  const iso = status?.native?.syncedAt || status?.folder?.syncedAt || status?.syncedAt;
  if (!iso) return 'Waiting for first backup';
  try { return `Last backup sync ${new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`; } catch { return 'Saved on this device'; }
}

function downloadBlob(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Settings({
  state, onDemoToggle, onNotifications, onEditProfile, onReset, onExport,
  onRebalance, showToast, storageStatus, onSyncNow, onUpdateSettings, onRestoreData,
}) {
  const [editProfile, setEditProfile] = useState(false);
  const [online, setOnline] = useState(() => {
    try { return typeof navigator === 'undefined' || navigator.onLine !== false; } catch { return true; }
  });
  const [installPrompt, setInstallPrompt] = useState(null);
  const [backupFolderName, setBackupFolderName] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [testAlertBusy, setTestAlertBusy] = useState(false);
  const [testConfirmBusy, setTestConfirmBusy] = useState(false);
  const fileInputRef = useRef(null);
  const native = isNativePlatform();
  const folderPickerAvailable = supportsDirectoryPicker();

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    const install = (e) => { e.preventDefault(); setInstallPrompt(e); };
    window.addEventListener('online', update); window.addEventListener('offline', update);
    window.addEventListener('beforeinstallprompt', install);
    getBackupFolderHandle().then((handle) => { if (handle?.name) setBackupFolderName(handle.name); }).catch(() => {});
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); window.removeEventListener('beforeinstallprompt', install); };
  }, []);

  const handleDemo = (on) => {
    if (on && !window.confirm('Load the FlowDay demo? This replaces the current schedule with sample data.')) return;
    if (!on && !window.confirm('Turn demo mode off? Your demo data will be cleared.')) return;
    onDemoToggle(on);
    showToast(on ? 'Demo day is ready to explore.' : 'Demo data cleared.');
  };

  const handleReset = () => {
    if (window.confirm('Reset FlowDay on this device? Any exported or folder backup files will remain available to restore.')) {
      onReset();
      showToast('Local app data cleared.');
    }
  };

  const install = async () => {
    if (!installPrompt) { showToast('Use your browser menu to add FlowDay to your home screen.'); return; }
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const testAlertNow = async () => {
    setTestAlertBusy(true);
    try {
      const granted = await onNotifications(true, { silent: true });
      if (!granted) {
        if (native && nativePlatformName() === 'android') {
          const opened = await openAndroidAppSettings('notifications');
          showToast(opened.status === 'opened'
            ? 'Notifications are blocked. Android notification settings are open; allow FlowDay, then try again.'
            : 'Open Android Settings → Apps → FlowDay → Notifications to allow the test alert.');
        } else {
          showToast('Notifications are not allowed. Review the Permissions panel above, then try the test again.');
        }
        return;
      }
      const result = await scheduleTestAlert(state.settings || {});
      showToast(result.status === 'scheduled'
        ? result.detail
        : result.detail || 'Could not schedule the test alert. In-app reminders remain available.');
    } catch (error) {
      showToast(error?.message || 'Could not schedule the test alert.');
    } finally { setTestAlertBusy(false); }
  };

  const testLockScreenConfirm = async () => {
    setTestConfirmBusy(true);
    try {
      const granted = await onNotifications(true, { silent: true });
      if (!granted) {
        if (native && nativePlatformName() === 'android') {
          const opened = await openAndroidAppSettings('notifications');
          showToast(opened.status === 'opened'
            ? 'Notifications are blocked. Allow FlowDay in Android notification settings, then try the confirm-action test again.'
            : 'Open Android Settings → Apps → FlowDay → Notifications to allow the confirm-action test.');
        } else {
          showToast('Notifications are not allowed. Review the Permissions panel above, then try the confirm-action test again.');
        }
        return;
      }
      const result = await scheduleTestConfirmAlert(state.settings || {});
      showToast(result.status === 'scheduled'
        ? result.detail
        : result.detail || 'Could not schedule the lock-screen confirmation test.');
    } catch (error) {
      showToast(error?.message || 'Could not schedule the lock-screen confirmation test.');
    } finally { setTestConfirmBusy(false); }
  };

  const exportData = async () => {
    try {
      await ensureFlowdayLocalFolder();
      downloadBlob(backupFileName(todayStr()), createBackupBundle(state));
      onExport();
    } catch (error) {
      showToast(error?.message || 'Could not create the backup file. Your on-device data is still saved.');
    }
  };

  const handleAutoBackup = async (enabled) => {
    if (native) return; // Native private-folder backups are automatic and intentionally always on.
    if (!enabled) {
      onUpdateSettings({ autoBackup: false });
      showToast('Folder auto-backup paused. IndexedDB still saves every change.');
      return;
    }
    if (!folderPickerAvailable) {
      showToast('This browser cannot silently sync folders. Use Download backup or Restore from file.');
      return;
    }
    setBackupBusy(true);
    try {
      let handle = await getBackupFolderHandle();
      if (!handle) handle = await requestBackupFolder();
      const snapshot = { ...state, settings: { ...state.settings, autoBackup: true } };
      const result = await syncPwaBackupToHandle(snapshot, handle);
      setBackupFolderName(result.path || handle.name || BACKUP_FOLDER);
      onUpdateSettings({ autoBackup: true });
      showToast(`Auto-backup connected · ${result.path || handle.name || BACKUP_FOLDER}`);
    } catch (error) {
      if (error?.name !== 'AbortError') showToast(error?.message || 'Could not connect the backup folder.');
    } finally { setBackupBusy(false); }
  };

  const chooseBackupFolder = async () => {
    if (!folderPickerAvailable) { showToast('Folder sync is not available in this browser.'); return; }
    setBackupBusy(true);
    try {
      const handle = await requestBackupFolder();
      setBackupFolderName(handle.name || BACKUP_FOLDER);
      if (state.settings?.autoBackup) {
        await syncPwaBackupToHandle(state, handle);
        showToast(`Backup folder changed to ${handle.name || BACKUP_FOLDER}.`);
      } else {
        showToast(`Folder connected · turn on Auto-Backup to sync changes.`);
      }
    } catch (error) {
      if (error?.name !== 'AbortError') showToast(error?.message || 'Could not select that folder.');
    } finally { setBackupBusy(false); }
  };

  const applyRestore = (data) => {
    if (!window.confirm('Restore this LifeRoutine backup? It will replace the current profile, schedule, reminders, hydration history, and streak on this device.')) return false;
    try {
      onRestoreData(data);
      showToast('Backup restored to this device.');
      return true;
    } catch (error) {
      showToast(error?.message || 'That backup could not be restored.');
      return false;
    }
  };

  const handleRestore = async () => {
    setRestoreBusy(true);
    try {
      let data = null;
      if (native) {
        data = await readNativeBackup();
        applyRestore(data);
        return;
      }
      try { data = await readBackupFromConnectedFolder(); } catch { /* fall through to a file picker */ }
      if (!data) {
        try { data = await restoreFromPickedFile(); } catch (error) {
          if (error?.name === 'AbortError') return;
          throw error;
        }
      }
      if (data) applyRestore(data);
      else fileInputRef.current?.click();
    } catch (error) {
      if (error?.name !== 'AbortError') showToast(error?.message || 'Could not read a backup file.');
    } finally { setRestoreBusy(false); }
  };

  const handleFileInput = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setRestoreBusy(true);
    try { applyRestore(JSON.parse(await file.text())); }
    catch (error) { showToast(error?.message || 'This is not a readable LifeRoutine backup.'); }
    finally { setRestoreBusy(false); }
  };

  const syncNow = async () => {
    setBackupBusy(true);
    try {
      const result = await onSyncNow();
      if (result.phase === 'warning') showToast(result.error || 'Local save is available, but folder sync needs attention.');
      else showToast(result.native?.synced || result.folder?.synced ? 'Device and backup folder are synced.' : 'Saved to on-device storage.');
    } catch (error) { showToast(error?.message || 'Could not sync the latest backup.'); }
    finally { setBackupBusy(false); }
  };

  const savedDates = new Set((state.tasks || []).map((task) => task.date).filter(Boolean)).size;
  const storagePath = native
    ? (storageStatus?.path || `App Data/${FLOWDAY_LOCAL_FOLDER}/backups`)
    : backupFolderName || storageStatus?.path || 'IndexedDB · private storage on this device';
  const storageLabel = storageStatus?.phase === 'saving'
    ? 'Saving changes…'
    : storageStatus?.phase === 'warning'
      ? 'Saved locally · backup needs attention'
      : storageStatus?.phase === 'synced'
        ? 'Saved locally · backup synced'
        : 'Saved locally on this device';
  const activeTheme = ACCENT_THEMES.find((theme) => theme.id === (state.settings?.accentTheme || DEFAULT_ACCENT_THEME)) || ACCENT_THEMES[0];

  return (
    <div className="screen" key="settings">
      <div className="topbar">
        <div><span className="ai-badge"><Icon name="gear" size={12} /> PREFERENCES</span><h1 style={{ marginTop: 8 }}>Make it yours.</h1><p className="small muted" style={{ marginTop: 4 }}>A little setup for a lighter day.</p></div>
      </div>

      <div className="settings-group theme-settings">
        <div className="theme-heading">
          <div><span className="tiny muted group-label">COLOR THEME</span><p className="small muted">Set the accent colors across your glass interface.</p></div>
          <span className="theme-current" style={{ '--theme-swatch': activeTheme.swatch }}>
            {activeTheme.label}{activeTheme.id === 'white' ? ' · Default' : ''}
          </span>
        </div>
        <div className="theme-grid" role="radiogroup" aria-label="Color theme">
          {ACCENT_THEMES.map((theme) => {
            const selected = activeTheme.id === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`${theme.label} theme${theme.id === 'white' ? ' (default)' : ''}`}
                className={`theme-option ${selected ? 'selected' : ''}`}
                onClick={() => onUpdateSettings({ accentTheme: theme.id })}
              >
                <span className="theme-swatch" style={{ '--theme-swatch': theme.swatch }} aria-hidden="true" />
                <span>{theme.label}</span>
                {selected && <Icon name="check" size={14} />}
              </button>
            );
          })}
        </div>
      </div>

      <PermissionsSetup
        state={state}
        storageStatus={storageStatus}
        onNotifications={onNotifications}
        onUpdateSettings={onUpdateSettings}
        onSyncNow={onSyncNow}
        showToast={showToast}
      />

      <div className="settings-group">
        <span className="tiny muted group-label">YOUR PROFILE</span>
        <button className="profile-card" onClick={() => setEditProfile(true)}>
          <span className="profile-avatar"><Icon name="heart" size={20} /></span>
          <span style={{ flex: 1, textAlign: 'left' }}><b>{state.profile?.age || '—'} years · {state.profile?.heightCm || '—'} cm</b><small>{state.profile?.weightKg || '—'} kg · {state.profile?.goal ? state.profile.goal === 'desk' ? 'High-Focus Desk Work' : state.profile.goal === 'active' ? 'Active / On-the-Go' : 'Energy & Sleep Recovery' : 'Set your health baseline'}</small></span>
          <Icon name="edit" size={17} />
        </button>
        <button className="setting-row setting-action" onClick={() => { onRebalance(); showToast('Your routine has a fresh rhythm.'); }}>
          <span className="setting-icon"><Icon name="sparkles" size={18} /></span><span className="setting-copy"><b>Re-balance my routine</b><small>Generate a fresh timing variation</small></span><Icon name="chevR" size={17} />
        </button>
      </div>

      <div className="settings-group">
        <span className="tiny muted group-label">YOUR WEEKLY RHYTHM</span>
        <WorkweekSetup
          days={state.profile?.weekendDays}
          onChange={(weekendDays) => {
            onEditProfile({ weekendDays, onboarded: true });
            showToast('Workdays and off-days are in sync.');
          }}
        />
      </div>

      <div className="glass storage-card">
        <div className="storage-title-row">
          <span className={`status-dot ${storageStatus?.phase === 'warning' ? '' : 'online'}`} />
          <div className="storage-title-copy"><span className="tiny muted">ON-DEVICE STORAGE</span><b>{storageLabel}</b></div>
          <span className={`storage-state ${storageStatus?.phase === 'warning' ? 'needs-attention' : ''}`}>{storageStatus?.phase === 'saving' ? 'SAVING' : storageStatus?.phase === 'warning' ? 'CHECK' : 'LOCAL'}</span>
        </div>
        <div className="storage-counts">
          <div><b>{savedDates}</b><small>saved dates</small></div>
          <div><b>{state.tasks?.length || 0}</b><small>tasks & reminders</small></div>
        </div>
        <div className="storage-path"><Icon name="cal" size={15} /><span><small>LOCAL BACKUP FOLDER</small><b>{storagePath}</b></span></div>
        {storageStatus?.error && <p className="storage-error">{storageStatus.error}</p>}
        <p className="storage-last"><Icon name="check" size={13} /> {humanDate(storageStatus)}</p>
        <div className="storage-actions">
          <button className="storage-btn" onClick={syncNow} disabled={backupBusy}><Icon name="sparkles" size={14} /> {backupBusy ? 'Syncing…' : 'Sync now'}</button>
          <button className="storage-btn" onClick={exportData}><Icon name="edit" size={14} /> Download backup</button>
        </div>
      </div>

      <div className="settings-group">
        <span className="tiny muted group-label">ROUTINE & REMINDERS</span>
        <OfficeWorkRhythmSetup
          config={state.settings?.workRhythm}
          officeWakeUp={state.settings?.officeWakeUp}
          weekendDays={state.profile?.weekendDays}
          customAudio={state.settings?.customAudio}
          onChange={(workRhythm) => onUpdateSettings({ workRhythm })}
        />
        <OfficeWakeUpSetup
          config={state.settings?.officeWakeUp}
          weekendDays={state.profile?.weekendDays}
          onChange={(officeWakeUp) => onUpdateSettings({ officeWakeUp })}
        />
        <RingtoneSettings settings={state.settings} onChange={onUpdateSettings} />
        <SwitchRow icon="bell" title="Scheduled task ringing" detail="Ring for tasks with a reminder set; turn off to silence task alerts" value={state.settings?.taskAlerts !== false} onChange={(taskAlerts) => onUpdateSettings({ taskAlerts })} />
        <SwitchRow icon="music" title="Sound alerts" detail="Plays your offline ringtone in-app and selects the matching Android notification channel" value={state.settings?.audioAlerts !== false} onChange={(audioAlerts) => onUpdateSettings({ audioAlerts })} />
        <SwitchRow icon="zap" title="In-app vibration" detail="Vibrates in-app and selects the matching Android notification channel when supported" value={state.settings?.vibration !== false} onChange={(vibration) => onUpdateSettings({ vibration })} />
        <SwitchRow
          icon="bell"
          title={native ? 'System notifications' : 'Browser notifications'}
          detail={state.settings?.notifications
            ? native
              ? 'Device alerts when notification permission is granted; in-app alerts also ring'
              : typeof Notification !== 'undefined' && Notification.permission === 'granted'
                ? 'System notifications for reminders; in-app alerts still ring'
                : typeof Notification !== 'undefined' && Notification.permission === 'denied'
                  ? 'Browser permission blocked; in-app alerts still ring'
                  : 'Enable system alerts; in-app alerts also ring'
            : 'In-app alerts stay on; enable background system notifications'}
          value={!!state.settings?.notifications}
          onChange={onNotifications}
        />
        <button type="button" className="setting-row setting-action test-alert-row" onClick={testAlertNow} disabled={testAlertBusy || testConfirmBusy}>
          <span className="setting-icon"><Icon name="bell" size={18} /></span>
          <span className="setting-copy"><b>{testAlertBusy ? 'Preparing test…' : 'Test Alert Now (5s)'}</b><small>Checks notification permission, Android channel sound and vibration; keep a browser tab open for web tests</small></span>
          <Icon name={testAlertBusy ? 'clock' : 'chevR'} size={17} />
        </button>
        <button type="button" className="setting-row setting-action test-alert-row" onClick={testLockScreenConfirm} disabled={testAlertBusy || testConfirmBusy}>
          <span className="setting-icon"><Icon name="check" size={18} /></span>
          <span className="setting-copy"><b>{testConfirmBusy ? 'Preparing confirmation test…' : 'Test Lock-Screen Confirm Alert'}</b><small>Android test-only notification with a background Confirm Task action; browsers can show an informational alert only</small></span>
          <Icon name={testConfirmBusy ? 'clock' : 'chevR'} size={17} />
        </button>
        <SwitchRow icon="zap" title="Demo mode" detail={state.settings?.demo ? 'Sample workday + health routine loaded' : 'Try the app with realistic sample data'} value={!!state.settings?.demo} onChange={handleDemo} />
        <div className="setting-row" style={{ cursor: 'pointer' }} onClick={install} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') install(); }}>
          <span className="setting-icon"><Icon name="plus" size={18} /></span><span className="setting-copy"><b>Install FlowDay</b><small>Add it to your home screen for app-like access</small></span><Icon name="chevR" size={17} />
        </div>
      </div>

      <div className="settings-group">
        <span className="tiny muted group-label">BACKUP & RESTORE</span>
        <SwitchRow
          icon="sparkles"
          title="Auto-Backup to Flowday Folder"
          detail={native ? `Automatic private app backup when available · App Data/${FLOWDAY_LOCAL_FOLDER}/backups; Download backup creates a portable JSON copy` : folderPickerAvailable ? (state.settings?.autoBackup ? `Automatic file sync · ${backupFolderName || BACKUP_FOLDER}` : 'Choose a folder and turn on auto-sync') : 'Not supported by this browser; use Download backup instead'}
          value={native || !!state.settings?.autoBackup}
          onChange={handleAutoBackup}
          disabled={native || !folderPickerAvailable || backupBusy}
        />
        {!native && folderPickerAvailable && <button className="setting-row setting-action" onClick={chooseBackupFolder} disabled={backupBusy}>
          <span className="setting-icon"><Icon name="cal" size={18} /></span><span className="setting-copy"><b>{backupFolderName ? 'Change backup folder' : 'Choose backup folder'}</b><small>Pick or create a {BACKUP_FOLDER} folder in the system picker</small></span><Icon name="chevR" size={17} />
        </button>}
        <button className="setting-row setting-action" onClick={handleRestore} disabled={restoreBusy}>
          <span className="setting-icon"><Icon name="edit" size={18} /></span><span className="setting-copy"><b>{restoreBusy ? 'Reading backup…' : 'Restore from Flowday Folder'}</b><small>{native ? `Restore the private app backup first; older Documents/${BACKUP_FOLDER} backups are read when accessible` : backupFolderName ? `Restore latest from ${backupFolderName} or choose a JSON file` : 'Choose a LifeRoutine_Backup JSON file from Files'}</small></span><Icon name="chevR" size={17} />
        </button>
        <button className="setting-row setting-action" onClick={() => fileInputRef.current?.click()} disabled={restoreBusy}>
          <span className="setting-icon"><Icon name="edit" size={18} /></span><span className="setting-copy"><b>Restore from a JSON file</b><small>Import a backup copied from another phone or Downloads</small></span><Icon name="chevR" size={17} />
        </button>
        <input ref={fileInputRef} type="file" accept=".json,application/json" hidden onChange={handleFileInput} />
      </div>

      <div className="settings-group">
        <span className="tiny muted group-label">YOUR DATA</span>
        <div className="local-status"><span className={`status-dot ${online ? 'online' : ''}`} /><div><b>{online ? 'Ready offline' : 'You’re offline'}</b><small>Your profile, dates, reminders & routines are stored on this device</small></div></div>
        <button className="setting-row setting-action danger-action" onClick={handleReset}>
          <span className="setting-icon"><Icon name="trash" size={18} /></span><span className="setting-copy"><b>Reset FlowDay</b><small>Clear local app data; backup files remain available to restore</small></span><Icon name="chevR" size={17} />
        </button>
      </div>
      <p className="privacy-note"><Icon name="heart" size={13} /> Private by design. Nothing is uploaded. Backup JSON files are not encrypted, so keep the selected folder private.</p>
      <div style={{ height: 20 }} />
      {editProfile && <ProfileSheet profile={state.profile} onClose={() => setEditProfile(false)} onSave={onEditProfile} />}
    </div>
  );
}
