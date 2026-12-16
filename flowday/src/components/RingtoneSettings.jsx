import { useEffect, useRef, useState } from 'react';
import Icon from './icons.jsx';
import {
  BUILT_IN_RINGTONES,
  DEFAULT_TASK_RINGTONE,
  DEFAULT_WAKE_RINGTONE,
  DEVICE_AUDIO_ID,
  startRingtone,
} from '../lib/alertAudio.js';
import { deleteAlertAudio, loadAlertAudio, saveAlertAudio } from '../lib/persistence.js';

function ToneSelect({ label, value, options, onChange, onPreview, disabled }) {
  return (
    <div className="tone-select-row">
      <label>{label}
        <select className="input tone-select" value={value || options[0]?.value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <button type="button" className="tone-preview-btn" aria-label={`Preview ${label.toLowerCase()}`} onClick={onPreview} disabled={disabled}>
        <Icon name="play" size={15} /> Preview
      </button>
    </div>
  );
}

export default function RingtoneSettings({ settings, onChange }) {
  const fileInfo = settings?.customAudio?.id === DEVICE_AUDIO_ID ? settings.customAudio : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const playerRef = useRef(null);

  useEffect(() => () => { playerRef.current?.stop(); }, []);

  useEffect(() => {
    const metadata = settings?.customAudio;
    if (metadata?.id !== DEVICE_AUDIO_ID) return undefined;
    let alive = true;
    loadAlertAudio(metadata).then((blob) => {
      if (alive && !blob) setError('The saved audio file is missing. Select it again to restore it.');
    });
    return () => { alive = false; };
  }, [settings?.customAudio]);

  const getAudio = async () => {
    if (settings?.customAudio?.id !== DEVICE_AUDIO_ID) return null;
    return loadAlertAudio(settings.customAudio);
  };

  const preview = async (toneId, repeat = false) => {
    playerRef.current?.stop();
    const customAudio = toneId === DEVICE_AUDIO_ID ? await getAudio() : null;
    if (toneId === DEVICE_AUDIO_ID && !customAudio) {
      setError('The saved audio file is not available on this device.');
      return;
    }
    setError('');
    try {
      playerRef.current = await startRingtone({ ringtoneId: toneId, customAudio, repeat, vibrate: false });
    } catch {
      setError('Audio preview is not available in this browser or WebView.');
    }
  };

  const saveFile = async (file) => {
    setError('');
    setStatus('');
    if (!file) return;
    setBusy(true);
    try {
      const metadata = await saveAlertAudio(file);
      onChange({ customAudio: metadata, wakeRingtone: DEVICE_AUDIO_ID, taskRingtone: DEVICE_AUDIO_ID });
      setStatus('Saved on this device.');
    } catch (saveError) {
      setError(saveError?.message || 'Could not save that audio file.');
    } finally { setBusy(false); }
  };

  const removeFile = async () => {
    playerRef.current?.stop();
    await deleteAlertAudio();
    const anchorRingtones = { ...settings?.workRhythm?.anchorRingtones };
    Object.keys(anchorRingtones).forEach((key) => {
      if (anchorRingtones[key] === DEVICE_AUDIO_ID) anchorRingtones[key] = 'default';
    });
    onChange({
      customAudio: null,
      wakeRingtone: settings?.wakeRingtone === DEVICE_AUDIO_ID ? DEFAULT_WAKE_RINGTONE : settings?.wakeRingtone,
      taskRingtone: settings?.taskRingtone === DEVICE_AUDIO_ID ? DEFAULT_TASK_RINGTONE : settings?.taskRingtone,
      ...(settings?.workRhythm ? { workRhythm: { ...settings.workRhythm, anchorRingtones } } : {}),
    });
    setError('');
    setStatus('Custom audio removed from this device.');
  };

  const ringtoneOptions = [
    ...BUILT_IN_RINGTONES.map((tone) => ({ value: tone.id, label: tone.label })),
    ...(fileInfo ? [{ value: DEVICE_AUDIO_ID, label: `My audio · ${fileInfo.name}` }] : []),
  ];
  const customReady = Boolean(fileInfo);

  return (
    <section className="ringtone-settings glass-soft" aria-label="Alert sounds">
      <div className="ringtone-heading">
        <span className="ringtone-icon"><Icon name="music" size={17} /></span>
        <div><b>Alert Sounds</b><small>Built-in tones work offline. Device audio stays on this phone.</small></div>
      </div>
      <ToneSelect
        label="Wake-up ringtone"
        value={settings?.wakeRingtone || DEFAULT_WAKE_RINGTONE}
        options={ringtoneOptions}
        disabled={busy}
        onChange={(wakeRingtone) => onChange({ wakeRingtone })}
        onPreview={() => preview(settings?.wakeRingtone || DEFAULT_WAKE_RINGTONE)}
      />
      <ToneSelect
        label="Scheduled-task ringtone"
        value={settings?.taskRingtone || DEFAULT_TASK_RINGTONE}
        options={ringtoneOptions}
        disabled={busy}
        onChange={(taskRingtone) => onChange({ taskRingtone })}
        onPreview={() => preview(settings?.taskRingtone || DEFAULT_TASK_RINGTONE)}
      />
      <div className="audio-file-actions">
        <label className={`audio-file-picker ${busy ? 'disabled' : ''}`}>
          <Icon name="upload" size={15} /> {busy ? 'Saving…' : customReady ? 'Replace device audio' : 'Choose audio file'}
          <input type="file" accept="audio/*,.mp3,.wav,.ogg,.oga,.m4a,.aac,.flac,.webm" disabled={busy} onChange={(event) => {
            const selected = event.target.files?.[0];
            saveFile(selected);
            event.target.value = '';
          }} />
        </label>
        {customReady && <>
          <span className="audio-file-name" title={fileInfo.name}>{fileInfo.name}</span>
          <button type="button" className="tone-preview-btn" onClick={() => preview(DEVICE_AUDIO_ID)}><Icon name="play" size={14} /> Test</button>
          <button type="button" className="audio-remove-btn" aria-label="Remove device audio" onClick={removeFile}><Icon name="close" size={14} /></button>
        </>}
      </div>
      <p className="ringtone-note">For a task-specific tone, open its task and choose an override. Repeating alerts can be dismissed from the ring screen.</p>
      {(error || status) && <p className={`ringtone-feedback ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{error || status}</p>}
    </section>
  );
}
