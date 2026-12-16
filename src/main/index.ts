import {
  app,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  shell,
  Tray
} from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import {
  ActivityContext,
  AlertPayload,
  AppSettings,
  AppSnapshot,
  BriefingPayload,
  CalendarEvent,
  CalendarOption,
  ConnectedGoogleAccount,
  EnrichedMeeting,
  SyncStatus
} from '../shared/types';
import { sampleLocalActivity, disposeActivityMonitor } from './activityMonitor';
import { buildLoginItemSettings } from './autoLaunch';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import { generateDemoEvents, getDemoCalendars } from './demoCalendar';
import {
  authenticateWithGoogleOAuth,
  fetchGoogleEvents,
  listGoogleCalendars,
  mergeMultiAccountEvents,
  parseGoogleClientCredentialsJson,
  refreshGoogleAccessToken
} from './googleCalendar';
import { FirebaseDesktopBridge } from './firebaseBridge';
import { recordMeetingOutcome, togglePin } from './learning';
import {
  buildFirebaseAlertPayload,
  buildFirebaseBriefingPayload,
  buildFirebaseTestPayload,
  DEFAULT_MOBILE_APP_URL,
  shouldSendMobilePush
} from './mobilePush';
import {
  BundledOAuthConfig,
  loadBundledOAuthConfig,
  resolveOAuthCredentials
} from './oauthConfig';
import { createTrayIconPng, TrayIconVariant } from './pngIcon';
import { buildBriefingPayload, enrichEvents, evaluateSchedulerTick } from './scheduler';
import { StateStore } from './store';
import { AppUpdaterController } from './updater';
import { WindowManager } from './windows';

const isSmokeTest = process.argv.includes('--smoke-test');

if (!isSmokeTest) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

let store: StateStore;
let windowManager: WindowManager;
let tray: Tray | null = null;
let lastTrayVariant: TrayIconVariant | null = null;

let rawEvents: CalendarEvent[] = [];
let enrichedMeetings: EnrichedMeeting[] = [];
let availableCalendars: CalendarOption[] = getDemoCalendars();
let activity: ActivityContext = {
  idleSeconds: 0,
  processName: '',
  windowTitle: '',
  category: 'other',
  updatedAt: Date.now()
};
let syncStatus: SyncStatus = {
  lastSyncedAt: null,
  syncing: false,
  error: null
};
let activeAlert: AlertPayload | null = null;
let activeBriefing: BriefingPayload | null = null;
let hasMiniBarMeeting = false;
let lastActivitySampleMs = 0;
let bundledOAuth: BundledOAuthConfig = { clientId: '', clientSecret: '' };
let activeAuthAbortController: AbortController | null = null;
const accountSyncErrors = new Map<string, string | null>();
let updater: AppUpdaterController;
let firebaseBridge: FirebaseDesktopBridge;
let syncPending = false;
let lastBroadcastDigest = '';
let lastBroadcastAt = 0;

function syncMiniBarVisibility(): void {
  if (!windowManager) return;
  const shouldShow =
    hasMiniBarMeeting &&
    !activeAlert &&
    !activeBriefing &&
    !windowManager.isDashboardVisible();
  if (shouldShow) {
    windowManager.showMiniBar();
  } else {
    windowManager.hideMiniBar();
  }
}

function openSafeExternal(url?: string): void {
  const safe = sanitizeExternalUrl(url);
  if (safe) {
    void shell.openExternal(safe);
  }
}

function getTrayImage(variant: TrayIconVariant): Electron.NativeImage {
  const buf = createTrayIconPng(variant, 32);
  return nativeImage.createFromBuffer(buf);
}

function getConnectedGoogleAccountsPublic(): ConnectedGoogleAccount[] {
  return store.getGoogleAccounts().map((acc) => ({
    email: acc.email,
    selectedCalendarIds: acc.selectedCalendarIds,
    calendars: acc.calendars,
    lastSyncedAt: acc.lastSyncedAt ?? null,
    error: accountSyncErrors.get(acc.email.toLowerCase()) ?? null
  }));
}

function getSnapshot(): AppSnapshot {
  const persisted = store.getState();
  const googleAccounts = getConnectedGoogleAccountsPublic();
  const resolvedCreds = resolveOAuthCredentials(persisted.settings, bundledOAuth);
  return {
    now: Date.now(),
    settings: persisted.settings,
    meetings: enrichedMeetings,
    learning: store.getLearning(),
    activity,
    syncStatus,
    availableCalendars,
    googleAccounts,
    googleConnected: persisted.settings.mode === 'google' && googleAccounts.length > 0,
    hasBundledGoogleAuth: Boolean(bundledOAuth.clientId),
    oauthCredentialSource: resolvedCreds.source,
    activeAlert,
    briefing: activeBriefing,
    updateState: updater.getState(),
    mobileAppUrl: DEFAULT_MOBILE_APP_URL,
    cloudSync: firebaseBridge
      ? firebaseBridge.getStatus()
      : {
          configured: false,
          signedIn: false,
          email: null,
          uid: null,
          registeredDevices: 0,
          lastSyncedAt: null,
          error: null
        }
  };
}

function computeSnapshotDigest(snap: AppSnapshot): string {
  return JSON.stringify({
    settings: snap.settings,
    syncStatus: snap.syncStatus,
    googleAccounts: snap.googleAccounts.map((a) => ({
      email: a.email,
      selectedCalendarIds: a.selectedCalendarIds,
      lastSyncedAt: a.lastSyncedAt,
      error: a.error,
      cals: a.calendars.length
    })),
    learningHistory: snap.learning.history.length,
    pinnedSeries: Object.values(snap.learning.series)
      .filter((s) => s.pin)
      .map((s) => `${s.key}:${s.pin}`),
    pinnedAttendees: Object.values(snap.learning.attendees)
      .filter((a) => a.pin)
      .map((a) => `${a.email}:${a.pin}`),
    meetings: snap.meetings.map((m) => [
      m.id,
      m.status,
      m.userAction ?? '',
      m.snoozeCount,
      m.importance.score,
      m.importance.pinned ?? '',
      m.missRisk.level
    ]),
    activity: [snap.activity.category, snap.activity.processName],
    activeAlert: snap.activeAlert
      ? [
          snap.activeAlert.meeting.id,
          snap.activeAlert.stage,
          Boolean(snap.activeAlert.isTest),
          snap.activeAlert.triggeredAt
        ]
      : null,
    briefing: snap.briefing ? [snap.briefing.period, snap.briefing.generatedAt] : null,
    updateState: [
      snap.updateState.status,
      snap.updateState.availableVersion ?? '',
      Math.round(snap.updateState.downloadPercent ?? 0),
      snap.updateState.message ?? ''
    ],
    cloudSync: [
      snap.cloudSync.signedIn,
      snap.cloudSync.registeredDevices,
      snap.cloudSync.lastSyncedAt ?? 0,
      snap.cloudSync.error ?? ''
    ]
  });
}

function broadcastSnapshot(force = true): void {
  const snap = getSnapshot();
  const digest = computeSnapshotDigest(snap);
  const now = Date.now();
  if (!force && digest === lastBroadcastDigest && now - lastBroadcastAt < 15_000) {
    return;
  }
  lastBroadcastDigest = digest;
  lastBroadcastAt = now;
  for (const win of windowManager.getAllWindows()) {
    if (!win.webContents.isLoading()) {
      win.webContents.send('mp:snapshot', snap);
    }
  }
}

async function getValidGoogleAccessTokenForAccount(
  email: string,
  forceRefresh = false
): Promise<string> {
  const tokens = store.getAccountTokens(email);
  if (!tokens) {
    throw new Error(`Not signed in as ${email}.`);
  }
  const { clientId, clientSecret } = resolveOAuthCredentials(
    store.getState().settings,
    bundledOAuth
  );
  if (!forceRefresh && Date.now() < tokens.expiresAt - 120_000) {
    return tokens.accessToken;
  }
  const refreshed = await refreshGoogleAccessToken(tokens, clientId, clientSecret);
  store.setAccountTokens(email, refreshed);
  return refreshed.accessToken;
}

async function syncCalendar(): Promise<void> {
  if (syncStatus.syncing) {
    syncPending = true;
    return;
  }
  const settings = store.getState().settings;
  syncStatus = { ...syncStatus, syncing: true, error: null };
  broadcastSnapshot();

  try {
    if (settings.mode === 'demo') {
      availableCalendars = getDemoCalendars();
      rawEvents = generateDemoEvents(Date.now(), settings.userEmail);
      syncStatus = { lastSyncedAt: Date.now(), syncing: false, error: null };
    } else {
      const accounts = store.getGoogleAccounts();
      if (accounts.length === 0) {
        availableCalendars = [];
        rawEvents = [];
        syncStatus = {
          lastSyncedAt: Date.now(),
          syncing: false,
          error: 'No Google accounts connected.'
        };
      } else {
        const now = Date.now();
        const timeMin = new Date(now - 6 * 3600_000).toISOString();
        const timeMax = new Date(now + 48 * 3600_000).toISOString();

        const settled = await Promise.allSettled(
          accounts.map(async (acc) => {
            try {
              const syncOneAccount = async (forceRefresh = false) => {
                const accessToken = await getValidGoogleAccessTokenForAccount(
                  acc.email,
                  forceRefresh
                );
                const calendars = await listGoogleCalendars(accessToken, acc.email);
                store.updateAccountCalendars(acc.email, calendars, true);

                // Read refreshed selectedCalendarIds after potential primary resolution
                const latestAcc = store
                  .getGoogleAccounts()
                  .find((a) => a.email.toLowerCase() === acc.email.toLowerCase());
                const selectedIds = latestAcc?.selectedCalendarIds ?? acc.selectedCalendarIds;

                const events = await fetchGoogleEvents(
                  accessToken,
                  calendars,
                  selectedIds,
                  timeMin,
                  timeMax,
                  acc.email
                );
                return { calendars, events };
              };

              let result: { calendars: CalendarOption[]; events: CalendarEvent[] };
              try {
                result = await syncOneAccount(false);
              } catch (firstErr) {
                const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
                if (/\b401\b|invalid_token|unauthorized/i.test(firstMsg)) {
                  result = await syncOneAccount(true);
                } else {
                  throw firstErr;
                }
              }

              accountSyncErrors.set(acc.email.toLowerCase(), null);
              return result;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              accountSyncErrors.set(acc.email.toLowerCase(), msg);
              throw err;
            }
          })
        );

        const allCalendars: CalendarOption[] = [];
        const allEventLists: CalendarEvent[][] = [];
        const errors: string[] = [];

        settled.forEach((res, idx) => {
          const email = accounts[idx].email;
          if (res.status === 'fulfilled') {
            allCalendars.push(...res.value.calendars);
            allEventLists.push(res.value.events);
          } else {
            allCalendars.push(...accounts[idx].calendars);
            const reason =
              res.reason instanceof Error ? res.reason.message : String(res.reason);
            errors.push(`${email}: ${reason}`);
          }
        });

        availableCalendars = allCalendars;
        rawEvents = mergeMultiAccountEvents(allEventLists);
        syncStatus = {
          lastSyncedAt: Date.now(),
          syncing: false,
          error: errors.length > 0 ? errors.join(' | ') : null
        };
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    syncStatus = { ...syncStatus, syncing: false, error: msg };
  }

  runSchedulerTick();
  void firebaseBridge.syncToCloud(enrichedMeetings, true);
  if (syncPending) {
    syncPending = false;
    void syncCalendar();
  }
}

function updateTrayVisuals(nextMeeting: EnrichedMeeting | null): void {
  if (!tray) return;
  const settings = store.getState().settings;
  const now = Date.now();
  const isPaused = Boolean(settings.pausedUntil && settings.pausedUntil > now);

  let variant: TrayIconVariant = 'normal';
  if (isPaused) variant = 'paused';
  else if (activeAlert?.stage === 'takeover') variant = 'takeover';
  else if (activeAlert?.stage === 'heads-up') variant = 'heads-up';

  if (variant !== lastTrayVariant) {
    tray.setImage(getTrayImage(variant));
    lastTrayVariant = variant;
  }

  let tooltip = 'MeetingPulse — No upcoming meetings';
  if (isPaused && settings.pausedUntil) {
    const remMin = Math.max(1, Math.ceil((settings.pausedUntil - now) / 60_000));
    tooltip = `MeetingPulse (Paused ${remMin}m)`;
  } else if (nextMeeting) {
    const mins = Math.round((Date.parse(nextMeeting.startIso) - now) / 60_000);
    const when = mins > 0 ? `in ${mins}m` : mins === 0 ? 'now' : `${Math.abs(mins)}m ago`;
    tooltip = `Next: ${nextMeeting.title} (${when})`;
  }
  tray.setToolTip(tooltip.slice(0, 120));
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const settings = store.getState().settings;
  const isPaused = Boolean(settings.pausedUntil && settings.pausedUntil > Date.now());

  const menu = Menu.buildFromTemplate([
    { label: 'Open MeetingPulse Dashboard', click: () => windowManager.openDashboard(true) },
    {
      label: 'Show Daily Briefing',
      click: () => triggerManualBriefing()
    },
    { type: 'separator' },
    {
      label: settings.showMiniBar ? 'Hide Top Countdown Mini-Bar' : 'Show Top Countdown Mini-Bar',
      click: () => {
        store.updateSettings({ showMiniBar: !settings.showMiniBar });
        runSchedulerTick();
      }
    },
    { label: 'Sync Calendar Now', click: () => void syncCalendar() },
    { type: 'separator' },
    {
      label: 'Test 3-Min Heads-Up Banner',
      click: () => triggerTestAlert('heads-up')
    },
    {
      label: 'Test 1-Min Screen Takeover',
      click: () => triggerTestAlert('takeover')
    },
    { type: 'separator' },
    isPaused
      ? {
          label: 'Resume Alerts Now',
          click: () => {
            store.updateSettings({ pausedUntil: null });
            rebuildTrayMenu();
            runSchedulerTick();
          }
        }
      : {
          label: 'Pause Alerts',
          submenu: [
            {
              label: 'For 30 minutes',
              click: () => {
                store.updateSettings({ pausedUntil: Date.now() + 30 * 60_000 });
                windowManager.hideAlert();
                activeAlert = null;
                rebuildTrayMenu();
                runSchedulerTick();
              }
            },
            {
              label: 'For 1 hour',
              click: () => {
                store.updateSettings({ pausedUntil: Date.now() + 60 * 60_000 });
                windowManager.hideAlert();
                activeAlert = null;
                rebuildTrayMenu();
                runSchedulerTick();
              }
            }
          ]
        },
    (Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore)
      ? {
          label: 'Windows Startup Settings...',
          click: () => {
            if (process.platform === 'win32') {
              void shell.openExternal('ms-settings:startupapps');
            }
          }
        }
      : {
          label: 'Start with Windows',
          type: 'checkbox',
          checked: settings.autoLaunch,
          click: (item) => {
            applyAutoLaunch(item.checked);
            store.updateSettings({ autoLaunch: item.checked });
            broadcastSnapshot();
          }
        }),
    ...(updater.getState().isStoreManaged
      ? []
      : [
          updater.getState().status === 'downloaded'
            ? {
                label: `Restart & Install Update v${updater.getState().availableVersion ?? ''}`,
                click: () => {
                  windowManager.setQuitting(true);
                  updater.quitAndInstall();
                }
              }
            : {
                label: 'Check for Updates...',
                click: () => {
                  void updater.checkForUpdates().then(() => {
                    windowManager.openDashboard(true, 'settings');
                  });
                }
              }
        ]),
    { type: 'separator' },
    {
      label: 'Quit MeetingPulse',
      click: () => {
        windowManager.setQuitting(true);
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function applyAutoLaunch(enabled: boolean): void {
  const loginSettings = buildLoginItemSettings({
    enabled,
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    env: process.env,
    isWindowsStore: Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore)
  });
  if (loginSettings) {
    app.setLoginItemSettings(loginSettings);
  }
}

function runSchedulerTick(): void {
  const nowMs = Date.now();
  const persisted = store.getState();

  // Sample local Windows foreground activity every 15s when a meeting is within 15 min
  const hasImminent = rawEvents.some((ev) => {
    if (ev.isAllDay || ev.userResponseStatus === 'declined') return false;
    const mins = (Date.parse(ev.startIso) - nowMs) / 60_000;
    return mins <= 15 && mins >= -5;
  });

  if (
    persisted.settings.activitySensingEnabled &&
    hasImminent &&
    nowMs - lastActivitySampleMs >= 15_000
  ) {
    lastActivitySampleMs = nowMs;
    void sampleLocalActivity().then((ctx) => {
      activity = ctx;
    });
  }

  const userEmails =
    persisted.settings.mode === 'google' && persisted.googleAccounts.length > 0
      ? persisted.googleAccounts.map((a) => a.email)
      : [persisted.settings.userEmail];

  const evalResult = evaluateSchedulerTick({
    events: rawEvents,
    activity,
    learning: store.getLearning(),
    settings: persisted.settings,
    eventActions: persisted.eventActions,
    lastBriefingDateKeys: persisted.lastBriefingDateKeys,
    activeAlert,
    nowMs,
    userEmails
  });

  enrichedMeetings = evalResult.meetings;

  // Record auto-detected missed meetings
  for (const missed of evalResult.missedToRecord) {
    const updatedLearning = recordMeetingOutcome(
      store.getLearning(),
      missed,
      'missed',
      missed.importance.score,
      missed.missRisk.score,
      nowMs
    );
    store.setLearning(updatedLearning);
    store.setEventAction(missed.id, (prev) => ({ ...prev, missedRecorded: true }));
  }

  for (const id of evalResult.nextHeadsUpIds) {
    store.setEventAction(id, (prev) => ({ ...prev, headsUpFired: true }));
  }
  for (const id of evalResult.nextTakeoverIds) {
    store.setEventAction(id, (prev) => ({ ...prev, takeoverFired: true }));
  }

  hasMiniBarMeeting = Boolean(evalResult.miniBarMeeting);

  // Fire alert if needed
  if (evalResult.alertToFire) {
    activeAlert = evalResult.alertToFire;
    windowManager.showAlert(activeAlert.stage);
    if (
      shouldSendMobilePush(
        persisted.settings.mobilePush,
        activeAlert.stage,
        activeAlert.meeting,
        activity
      )
    ) {
      void firebaseBridge.sendPushRequest(
        buildFirebaseAlertPayload(
          persisted.settings.mobilePush,
          activeAlert.stage,
          activeAlert.meeting,
          DEFAULT_MOBILE_APP_URL
        )
      );
    }
  } else if (activeAlert && !activeAlert.isTest) {
    const current = enrichedMeetings.find((m) => m.id === activeAlert?.meeting.id);
    if (
      !current ||
      current.importance.pinned === 'muted' ||
      current.userAction === 'joined' ||
      current.userAction === 'already-in' ||
      current.userAction === 'skipped' ||
      (current.snoozedUntil && current.snoozedUntil > nowMs) ||
      nowMs - Date.parse(current.startIso) > 10 * 60_000 ||
      nowMs >= Date.parse(current.endIso)
    ) {
      activeAlert = null;
      windowManager.hideAlert();
    } else {
      activeAlert = { ...activeAlert, meeting: current };
    }
  }

  // Trigger scheduled briefing
  if (evalResult.briefingToTrigger) {
    const period = evalResult.briefingToTrigger.period;
    const d = new Date(nowMs);
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    store.markBriefingShown(period, dateKey);
    activeBriefing = evalResult.briefingToTrigger;
    windowManager.showBriefing();
    if (persisted.settings.mobilePush.enabled && persisted.settings.mobilePush.sendBriefings) {
      void firebaseBridge.sendPushRequest(
        buildFirebaseBriefingPayload(
          persisted.settings.mobilePush,
          activeBriefing,
          DEFAULT_MOBILE_APP_URL
        )
      );
    }
  }

  syncMiniBarVisibility();

  const nextUpcoming =
    enrichedMeetings.find(
      (m) =>
        !m.isAllDay &&
        m.userResponseStatus !== 'declined' &&
        m.importance.pinned !== 'muted' &&
        m.userAction !== 'joined' &&
        m.userAction !== 'already-in' &&
        m.userAction !== 'skipped' &&
        m.status !== 'ended'
    ) ?? null;

  updateTrayVisuals(nextUpcoming);
  broadcastSnapshot(false);
}

function triggerTestAlert(stage: 'heads-up' | 'takeover'): void {
  const target =
    enrichedMeetings.find(
      (m) =>
        !m.isAllDay &&
        m.status !== 'ended' &&
        m.importance.pinned !== 'muted' &&
        m.userAction !== 'skipped' &&
        m.userResponseStatus !== 'declined'
    ) ??
    enrichedMeetings.find(
      (m) => !m.isAllDay && m.importance.pinned !== 'muted' && m.userResponseStatus !== 'declined'
    ) ??
    enrichEvents(
      generateDemoEvents(Date.now(), store.getState().settings.userEmail),
      activity,
      store.getLearning(),
      store.getState().settings,
      {},
      Date.now()
    )[1];

  if (!target) return;
  activeAlert = {
    meeting: target,
    stage,
    triggeredAt: Date.now(),
    isTest: true
  };
  windowManager.showAlert(stage);
  syncMiniBarVisibility();
  broadcastSnapshot();
}

function triggerManualBriefing(period?: 'morning' | 'afternoon'): void {
  const hour = new Date().getHours();
  const chosen = period ?? (hour < 12 ? 'morning' : 'afternoon');
  activeBriefing = buildBriefingPayload(chosen, enrichedMeetings, Date.now());
  windowManager.showBriefing();
  syncMiniBarVisibility();
  broadcastSnapshot();
}

function resolveEventAction(eventId: string, action: 'joined' | 'already-in' | 'skipped'): void {
  const nowMs = Date.now();
  const meeting =
    enrichedMeetings.find((m) => m.id === eventId) ??
    (activeAlert?.meeting.id === eventId ? activeAlert.meeting : undefined);

  if (action === 'joined' && meeting?.meetingLink?.url) {
    openSafeExternal(meeting.meetingLink.url);
  } else if (action === 'joined' && meeting?.htmlLink) {
    openSafeExternal(meeting.htmlLink);
  }

  if (activeAlert?.isTest && activeAlert.meeting.id === eventId) {
    activeAlert = null;
    windowManager.hideAlert();
    syncMiniBarVisibility();
    broadcastSnapshot();
    return;
  }

  const alreadyRecorded = store.getEventAction(eventId).action === action;

  store.setEventAction(eventId, (prev) => ({
    ...prev,
    action,
    snoozedUntil: undefined
  }));

  if (meeting && !alreadyRecorded) {
    const updated = recordMeetingOutcome(
      store.getLearning(),
      meeting,
      action,
      meeting.importance.score,
      meeting.missRisk.score,
      nowMs
    );
    store.setLearning(updated);
  }

  if (activeAlert?.meeting.id === eventId) {
    activeAlert = null;
    windowManager.hideAlert();
  }

  runSchedulerTick();
  void firebaseBridge.syncToCloud(enrichedMeetings, true);
  if (syncPending) {
    syncPending = false;
    void syncCalendar();
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('mp:get-snapshot', () => getSnapshot());

  ipcMain.handle('mp:join-meeting', (_e, eventId: string) => {
    resolveEventAction(eventId, 'joined');
  });

  ipcMain.handle('mp:mark-already-in', (_e, eventId: string) => {
    resolveEventAction(eventId, 'already-in');
  });

  ipcMain.handle('mp:skip-meeting', (_e, eventId: string) => {
    resolveEventAction(eventId, 'skipped');
  });

  ipcMain.handle('mp:snooze-meeting', (_e, eventId: string, minutes: number) => {
    if (activeAlert?.isTest && activeAlert.meeting.id === eventId) {
      activeAlert = null;
      windowManager.hideAlert();
      syncMiniBarVisibility();
      broadcastSnapshot();
      return;
    }
    const snoozedStage =
      activeAlert && !activeAlert.isTest && activeAlert.meeting.id === eventId
        ? activeAlert.stage
        : null;
    store.setEventAction(eventId, (prev) => ({
      ...prev,
      snoozedUntil: Date.now() + Math.max(1, minutes) * 60_000,
      snoozeCount: prev.snoozeCount + 1,
      headsUpFired: snoozedStage === 'heads-up' ? false : prev.headsUpFired,
      takeoverFired: false
    }));
    if (activeAlert?.meeting.id === eventId) {
      activeAlert = null;
      windowManager.hideAlert();
    }
    runSchedulerTick();
  });

  ipcMain.handle('mp:clear-meeting-action', (_e, eventId: string) => {
    store.clearEventAction(eventId);
    runSchedulerTick();
  });

  ipcMain.handle(
    'mp:toggle-pin',
    (_e, kind: 'series' | 'attendee', key: string, label: string, pin: 'vip' | 'muted' | null) => {
      const updated = togglePin(store.getLearning(), kind, key, label, pin);
      store.setLearning(updated);
      runSchedulerTick();
      void firebaseBridge.syncToCloud(enrichedMeetings, true);
    }
  );

  ipcMain.handle('mp:update-settings', (_e, partial: Partial<AppSettings>) => {
    const prevMode = store.getState().settings.mode;
    const prevCals = JSON.stringify(store.getState().settings.selectedCalendarIds);
    const updated = store.updateSettings(partial);
    if (typeof partial.autoLaunch === 'boolean') {
      applyAutoLaunch(partial.autoLaunch);
    }
    rebuildTrayMenu();
    if (
      updated.mode !== prevMode ||
      JSON.stringify(updated.selectedCalendarIds) !== prevCals
    ) {
      void syncCalendar();
    } else {
      runSchedulerTick();
      void firebaseBridge.syncToCloud(enrichedMeetings, true);
    }
  });

  ipcMain.handle('mp:sync-now', async () => {
    await syncCalendar();
  });

  ipcMain.handle('mp:connect-google', async (_e, loginHint?: string) => {
    try {
      activeAuthAbortController?.abort();
      const controller = new AbortController();
      activeAuthAbortController = controller;

      const { clientId, clientSecret } = resolveOAuthCredentials(
        store.getState().settings,
        bundledOAuth
      );
      const { tokens, email } = await authenticateWithGoogleOAuth(
        clientId,
        clientSecret,
        (url) => shell.openExternal(url),
        controller.signal,
        loginHint
      );
      if (activeAuthAbortController === controller) {
        activeAuthAbortController = null;
      }
      const accountEmail = (email || store.getState().settings.userEmail || 'google-account').toLowerCase();
      store.upsertGoogleAccount(accountEmail, tokens);
      accountSyncErrors.set(accountEmail, null);
      store.updateSettings({
        mode: 'google',
        onboardingDismissed: true,
        userEmail: accountEmail
      });
      if (!store.getFirebaseSession()) {
        await firebaseBridge.signInWithGoogleTokens(accountEmail, tokens).catch(() => undefined);
      }
      await syncCalendar();
      return { ok: true };
    } catch (err) {
      activeAuthAbortController = null;
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('mp:cancel-google-auth', () => {
    activeAuthAbortController?.abort();
    activeAuthAbortController = null;
  });

  ipcMain.handle('mp:disconnect-google', async () => {
    store.clearAllGoogleAccounts();
    firebaseBridge.signOut();
    accountSyncErrors.clear();
    store.updateSettings({ mode: 'demo', selectedCalendarIds: ['primary'] });
    await syncCalendar();
  });

  ipcMain.handle('mp:remove-google-account', async (_e, email: string) => {
    store.removeGoogleAccount(email);
    accountSyncErrors.delete(email.toLowerCase());
    const remaining = store.getGoogleAccounts();
    if (remaining.length === 0) {
      store.updateSettings({ mode: 'demo' });
    } else if (store.getState().settings.userEmail.toLowerCase() === email.toLowerCase()) {
      store.updateSettings({ userEmail: remaining[0].email });
    }
    await syncCalendar();
  });

  ipcMain.handle(
    'mp:set-account-calendars',
    async (_e, email: string, calendarIds: string[]) => {
      store.setAccountSelectedCalendars(email, calendarIds);
      await syncCalendar();
    }
  );

  ipcMain.handle('mp:import-google-json', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Google OAuth Client Credentials JSON',
      filters: [{ name: 'JSON files', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, error: 'Cancelled' };
    }
    try {
      const content = fs.readFileSync(result.filePaths[0], 'utf8');
      const { clientId, clientSecret } = parseGoogleClientCredentialsJson(content);
      store.updateSettings({
        googleClientId: clientId,
        googleClientSecret: clientSecret
      });
      broadcastSnapshot();
      return { ok: true, clientId };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('mp:test-alert', (_e, stage: 'heads-up' | 'takeover') => {
    triggerTestAlert(stage);
  });

  ipcMain.handle('mp:show-briefing', (_e, period?: 'morning' | 'afternoon') => {
    triggerManualBriefing(period);
  });

  ipcMain.handle('mp:dismiss-briefing', () => {
    activeBriefing = null;
    windowManager.hideBriefing();
    syncMiniBarVisibility();
    broadcastSnapshot();
  });

  ipcMain.handle('mp:open-dashboard', (_e, tab?: string) => {
    windowManager.openDashboard(true, tab);
  });

  ipcMain.handle('mp:reset-learning', () => {
    store.resetLearning();
    runSchedulerTick();
  });

  ipcMain.handle('mp:pause-alerts', (_e, minutes: number | null) => {
    const pausedUntil = minutes && minutes > 0 ? Date.now() + minutes * 60_000 : null;
    store.updateSettings({ pausedUntil });
    if (pausedUntil) {
      activeAlert = null;
      windowManager.hideAlert();
    }
    rebuildTrayMenu();
    runSchedulerTick();
  });

  ipcMain.handle('mp:check-for-updates', async () => updater.checkForUpdates());

  ipcMain.handle('mp:install-update', () => {
    windowManager.setQuitting(true);
    updater.quitAndInstall();
  });

  ipcMain.handle('mp:open-releases', () => {
    openSafeExternal(updater.getState().releasesUrl);
  });

  ipcMain.handle('mp:test-mobile-push', async () => {
    await firebaseBridge.syncToCloud(enrichedMeetings, true);
    return firebaseBridge.sendPushRequest(
      buildFirebaseTestPayload(store.getState().settings.mobilePush, DEFAULT_MOBILE_APP_URL)
    );
  });

  ipcMain.handle('mp:sync-cloud-now', async () => {
    await firebaseBridge.syncToCloud(enrichedMeetings, true);
  });

  ipcMain.handle('mp:delete-cloud-data', async () => firebaseBridge.deleteCloudData());

  ipcMain.handle('mp:set-cloud-account', async (_event, email: string) => {
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail) {
      return { ok: false, error: 'Select a valid Google account.' };
    }
    const tokens = store.getAccountTokens(cleanEmail);
    if (!tokens || (!tokens.idToken && !tokens.accessToken)) {
      return { ok: false, error: `Reconnect ${cleanEmail} first so Phone Sync can use it.` };
    }
    try {
      await firebaseBridge.signInWithGoogleTokens(cleanEmail, tokens);
      await firebaseBridge.syncToCloud(enrichedMeetings, true);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('mp:open-external-url', (_event, url: string) => {
    openSafeExternal(url);
  });

  ipcMain.handle('mp:reset-window-positions', () => {
    store.setMiniBarPosition(null);
    store.setHeadsUpPosition(null);
    windowManager.resetFloatingPositions();
  });

  ipcMain.handle('mp:open-startup-settings', () => {
    if (process.platform === 'win32') {
      void shell.openExternal('ms-settings:startupapps');
    }
  });
}

app.on('second-instance', () => {
  windowManager?.openDashboard(true);
});

app.on('window-all-closed', () => {
  // Keep tray app running on Windows even when dashboard is closed/hidden
});

app.on('before-quit', () => {
  disposeActivityMonitor();
});

void app.whenReady().then(async () => {
  bundledOAuth = loadBundledOAuthConfig([
    typeof process.resourcesPath === 'string' ? process.resourcesPath : '',
    path.join(app.getAppPath(), 'build'),
    app.getAppPath()
  ]);

  store = new StateStore(app.getPath('userData'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64'))
  });

  windowManager = new WindowManager({
    getMiniBarPosition: () => store.getMiniBarPosition(),
    setMiniBarPosition: (pos) => store.setMiniBarPosition(pos),
    getHeadsUpPosition: () => store.getHeadsUpPosition(),
    setHeadsUpPosition: (pos) => store.setHeadsUpPosition(pos),
    onDashboardVisibilityChange: () => syncMiniBarVisibility()
  });

  updater = new AppUpdaterController(
    app.getVersion(),
    app.isPackaged,
    () => {
      rebuildTrayMenu();
      broadcastSnapshot();
    },
    process.env,
    Boolean((process as NodeJS.Process & { windowsStore?: boolean }).windowsStore)
  );

  firebaseBridge = new FirebaseDesktopBridge(store, () => {
    broadcastSnapshot();
  });

  if (isSmokeTest) {
    const rendererIndex = path.join(app.getAppPath(), 'dist-renderer', 'index.html');
    const preloadJs = path.join(__dirname, '..', 'preload', 'index.js');
    const iconBuf = createTrayIconPng('normal', 32);
    const demoEvents = generateDemoEvents(Date.now(), store.getState().settings.userEmail);
    const enriched = enrichEvents(
      demoEvents,
      activity,
      store.getLearning(),
      store.getState().settings,
      {},
      Date.now()
    );
    const ok =
      fs.existsSync(rendererIndex) &&
      fs.existsSync(preloadJs) &&
      iconBuf.length > 0 &&
      enriched.length > 0;
    console.log(
      JSON.stringify({
        status: ok ? 'SMOKE_TEST_OK' : 'SMOKE_TEST_FAILED',
        rendererIndexExists: fs.existsSync(rendererIndex),
        preloadJsExists: fs.existsSync(preloadJs),
        iconBytes: iconBuf.length,
        demoMeetings: enriched.length,
        hasBundledGoogleAuth: Boolean(bundledOAuth.clientId)
      })
    );
    setTimeout(() => app.exit(ok ? 0 : 1), 300);
    return;
  }

  registerIpcHandlers();
  applyAutoLaunch(store.getState().settings.autoLaunch);

  tray = new Tray(getTrayImage('normal'));
  tray.on('click', () => windowManager.openDashboard(true));
  tray.on('double-click', () => windowManager.openDashboard(true));
  rebuildTrayMenu();

  const startMinimized = process.argv.includes('--minimized');
  windowManager.openDashboard(!startMinimized);

  await syncCalendar();
  updater.startPeriodicChecks();

  powerMonitor.on('resume', () => {
    void syncCalendar();
    runSchedulerTick();
  });
  powerMonitor.on('unlock-screen', () => {
    void syncCalendar();
    runSchedulerTick();
  });

  // 1-second precision tick for countdowns & escalation
  setInterval(() => {
    runSchedulerTick();
  }, 1000);

  // 2-minute calendar background sync
  setInterval(() => {
    void syncCalendar();
  }, 120_000);
});
