# FlowDay / LifeRoutine

A mobile-first wellness and daily-planning PWA with optional Capacitor Android/iOS shells. Profile, routines, reminders, hydration, streaks, and completion history are persisted locally. No account or cloud service is required.

## Web / PWA

```bash
npm install
npm run dev
npm run build
npm run preview
```

The production build includes `public/manifest.json`, install icons, iOS startup images, and a versioned service worker that precaches the built app shell and assets. Serve the production build over HTTPS (or localhost) to install it. On iPhone, use Safari → Share → Add to Home Screen; on Android, use the browser’s Install/Add to Home Screen action.

## Capacitor Android / iOS

Capacitor 7, Filesystem, and SplashScreen are installed. Both native platform projects are scaffolded in `android/` and `ios/`.

```bash
npm run android:sync
npm run android:open
# or
npm run ios:sync
npm run ios:open
```

To produce native builds from a machine with the required toolchains:

```bash
npm run android:build   # requires Android Studio / SDK / Java
npm run ios:build       # requires macOS, Xcode, and CocoaPods/SwiftPM setup
```

`android/` and `ios/` are native projects; open them in Android Studio or Xcode to set signing, package distribution, and device permissions. The sandbox can build the web/PWA assets, but does not include the Android SDK or Xcode needed to sign an APK/IPA.

### Android Confirm Task notifications

Android task and health-routine reminders use FlowDay’s `AlarmManager` + `BroadcastReceiver` path, not the Capacitor action Activity. Each notification carries the task ID and displays the task title, scheduled time, and priority. Its **Confirm Task** button records a completion receipt synchronously in private Android app storage, dismisses the alert, and does not start the app/WebView. When FlowDay next opens or resumes, it applies that receipt through an idempotent completion path, persists the updated state to IndexedDB/localStorage, then acknowledges the native receipt. Existing water and streak completion side effects are retained.

The native implementation is in `android/app/src/main/java/com/flowday/app/FlowdayTaskReminderScheduler.java`, `FlowdayTaskReminderReceiver.java`, and `FlowdayBackgroundNotificationsPlugin.java`; JavaScript scheduling and state handoff are in `src/lib/backgroundNotifications.js`, `src/lib/notifications.js`, and `src/lib/store.js`. Android requests `POST_NOTIFICATIONS`; exact-alarm access is optional and Android may delay reminders without it. Notifications request public lock-screen visibility so the task title, time, priority, and action can appear; Android’s device-wide lock-screen privacy settings can still hide them. Settings → **Test Lock-Screen Confirm Alert** schedules a test-only action that never completes a real task. Browser/iOS fallback alerts are informational and do not claim to provide Android background actions.

After changing native Java or manifest code, rebuild/sync the wrapper and reinstall it; a web-only refresh is not enough:

```bash
npm run android:sync
npm run android:open
# In Android Studio: build and install the updated app on a device
```

On native launch the app creates `Documents/LifeRoutine_Data/` and automatically writes:

- `profile_and_health.json` — profile, calculated health metrics, hydration history, and baseline routine.
- `routines_by_date.json` — scheduled items grouped by `YYYY-MM-DD`, reminders, and completion history.
- `LifeRoutine_Backup_Latest.json` and `LifeRoutine_Backup_YYYY-MM-DD.json` — complete restorable snapshots.

On iOS, the Documents folder is exposed in Files through the file-sharing keys in `Info.plist`. Android uses Capacitor Filesystem’s `Directory.Documents`; Android 11+ restricts the app to its own files, which FlowDay creates. The Android 10 legacy flag is enabled for the Documents API.

## On-device autosave and backup

- State is mirrored to IndexedDB and localStorage on every change; the IndexedDB database is `liferoutine-device-data`.
- Native Capacitor builds sync the JSON files to the Documents folder after every profile, routine, schedule, reminder, hydration, completion, or settings update.
- In browsers that support the File System Access API, Settings → **Auto-Backup to Phone Folder** lets the user choose a parent folder once. FlowDay creates/uses a `LifeRoutine_Data` subfolder and updates a dated JSON backup plus `LifeRoutine_Backup_Latest.json` after changes.
- **Restore from Phone Folder** loads the native latest snapshot, the connected browser folder, or a JSON backup selected through the system file picker. The restore replaces the current local state after confirmation.
- Download Backup remains available as a portable JSON export. Backup data is not uploaded. JSON backup files are unencrypted; keep the chosen folder/device private.

Browser sandboxes limit silent file access: iOS Safari’s installed PWA does not expose the File System Access API, and browsers do not permit an app to silently write into Downloads without a user-selected folder. On those browsers, local IndexedDB autosave still works; use Download Backup and Restore from File. Native Capacitor builds provide automatic Documents-folder syncing.

## Weekend routines and month planning

Onboarding and Settings let you choose Fri–Sat, Sat–Sun, or custom weekend days. Selected days use a later wake window, flexible meals, active recovery, an outdoor walk, and personal recharge instead of desk-style stretch prompts. The preference is part of the locally saved profile and backup.

Schedule → **Auto-Generate Month** (also available in the calendar sheet) adds date-aware health routines, weekday focus blocks, a weekly review before the weekend, a weekend reset, and health/weight check-ins on the 1st and 15th. Generated entries are month-marked, so Regenerate/Clear affects those entries only; user-created meetings and personal tasks remain. Calendar dots are filled for populated workdays and outlined for populated weekend days.

## Code map

- `src/lib/engine.js` — biometric estimates, date-aware weekday/weekend routines, conflict-aware month generation, date/time helpers, and demo data.
- `test/scheduling.test.js` — weekend, date coverage, deduplication, custom-task preservation, and schedule-conflict tests.
- `src/lib/persistence.js` — IndexedDB plus localStorage migration/fallback.
- `src/lib/deviceBackup.js` — Capacitor Documents sync, browser folder sync, backup format, and restore validation.
- `src/lib/store.js` — app state, autosave lifecycle, and durable Android confirmation reconciliation.
- `src/lib/notifications.js` / `src/lib/backgroundNotifications.js` — reminder content, scheduling, browser-safe fallback, and Capacitor bridge calls.
- `src/lib/taskCompletion.js` — explicit, idempotent task completion with existing hydration/streak effects.
- `android/app/src/main/java/com/flowday/app/FlowdayTaskReminder*.java` — Android alarm, notification action receiver, and native plugin.
- `test/notifications.test.js` and `test/task-completion.test.js` — reminder identity/content, browser fallback, and idempotency regressions.
- `src/components/` — onboarding, Today, Health, Schedule, Settings, and sheets.
- `public/manifest.json` and `public/sw.js` — install/offline web app configuration.
- `capacitor.config.json`, `android/`, and `ios/` — native shell configuration/projects.

Health metrics are wellness estimates, not medical advice. Biometrics and routine details stay on the device unless the user explicitly exports a backup.
