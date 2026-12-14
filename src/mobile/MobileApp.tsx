import {
  Bell,
  Brain,
  Calendar,
  CheckCircle2,
  Coffee,
  Download,
  ExternalLink,
  Lock,
  MapPin,
  RefreshCw,
  RotateCcw,
  Share,
  SkipForward,
  Sparkles,
  Star,
  Users,
  VolumeX,
  X,
  Zap
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { generateDemoEvents } from '../main/demoCalendar';
import { recordMeetingOutcome, togglePin } from '../main/learning';
import { buildBriefingPayload, enrichEvents } from '../main/scheduler';
import { playAlertChime } from '../renderer/sound';
import {
  formatCountdown,
  formatProviderName,
  formatTimeRange,
  getNextActionableMeeting,
  isToday
} from '../renderer/utils';
import {
  fetchGoogleEvents,
  listGoogleCalendars,
  mergeMultiAccountEvents
} from '../shared/calendarApi';
import {
  ActivityContext,
  AppSettings,
  CalendarEvent,
  EnrichedMeeting,
  LearningState,
  MobileSyncPayload
} from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import {
  attemptSilentGoogleRefresh,
  consumeGoogleWebRedirect,
  DEFAULT_GOOGLE_WEB_CLIENT_ID,
  getCanonicalRedirectUri,
  startGoogleWebSignIn
} from './googleWebAuth';
import { decodeMobileSyncPayload } from './mobileSync';
import {
  applyMobileAction,
  clearMobileAction,
  loadMobileState,
  MobileGoogleAccount,
  MobilePersistedState,
  saveMobileState,
  snoozeMobileAction
} from './mobileStore';
import {
  applyMobileRemoteUpdate,
  checkForMobileRemoteUpdate,
  getNotificationPermissionState,
  MobileNotificationPermission,
  requestMobileNotificationPermission,
  sendMobileNtfyNotification,
  showMobileSystemNotification
} from './mobileNotifications';

type MobileTab = 'today' | 'briefing' | 'insights' | 'accounts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone)
  );
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

const MOBILE_ACTIVITY: ActivityContext = {
  idleSeconds: 0,
  processName: 'Mobile',
  windowTitle: 'MeetingPulse Mobile',
  category: 'other',
  updatedAt: 0
};

export function MobileApp() {
  const [state, setState] = useState<MobilePersistedState>(loadMobileState);
  const [tab, setTab] = useState<MobileTab>('today');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [rawEvents, setRawEvents] = useState<CalendarEvent[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState(state.webClientId);
  const lastAlertKey = useRef<string>('');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandalone);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(false);
  const isIos = useMemo(() => detectIos(), []);
  const [notifPermission, setNotifPermission] = useState<MobileNotificationPermission>(
    getNotificationPermissionState
  );
  const [updateAvailable, setUpdateAvailable] = useState<{
    available: boolean;
    remoteVersion?: string;
    message?: string;
    checking?: boolean;
  }>({ available: false });
  const [testTakeoverMeeting, setTestTakeoverMeeting] = useState<EnrichedMeeting | null>(null);
  const [ntfyTestMsg, setNtfyTestMsg] = useState<string | null>(null);
  const stateRef = useRef<MobilePersistedState>(state);
  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  stateRef.current = state;

  const runRemoteUpdateCheck = useCallback(async (manual = false) => {
    if (manual) {
      setUpdateAvailable((prev) => ({ ...prev, checking: true, message: 'Checking for updates...' }));
    }
    const res = await checkForMobileRemoteUpdate(__MOBILE_BUILD_ID__);
    if (res.error) {
      setUpdateAvailable((prev) => ({
        ...prev,
        checking: false,
        message: manual ? res.error : prev.message
      }));
      return;
    }
    if (res.updateAvailable) {
      setUpdateAvailable({
        available: true,
        remoteVersion: res.remoteVersion,
        checking: false,
        message: `New version v${res.remoteVersion ?? __MOBILE_APP_VERSION__} is ready.`
      });
    } else {
      setUpdateAvailable({
        available: false,
        checking: false,
        message: manual ? `You're on the latest build (v${__MOBILE_APP_VERSION__}).` : undefined
      });
    }
  }, []);

  const updateState = useCallback((updater: (prev: MobilePersistedState) => MobilePersistedState) => {
    setState((prev) => {
      const next = updater(prev);
      stateRef.current = next;
      saveMobileState(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const syncNow = useCallback(
    async (explicitTarget?: MobilePersistedState) => {
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        return;
      }
      const targetState = explicitTarget ?? stateRef.current;
      syncInFlightRef.current = true;
      setSyncing(true);
      setSyncMsg(null);
      try {
        if (targetState.mode === 'demo' || targetState.accounts.length === 0) {
          setRawEvents(generateDemoEvents(Date.now(), targetState.userEmail));
          lastSyncAtRef.current = Date.now();
          return;
        }

        const now = Date.now();
        const timeMin = new Date(now - 6 * 3600_000).toISOString();
        const timeMax = new Date(now + 48 * 3600_000).toISOString();

        const updatedAccounts: MobileGoogleAccount[] = [...targetState.accounts];
        const eventLists: CalendarEvent[][] = [];
        const errors: string[] = [];

        await Promise.all(
          updatedAccounts.map(async (acc, idx) => {
            let activeAccount = acc;
            if (Date.now() >= acc.expiresAt - 60_000) {
              const silent = await attemptSilentGoogleRefresh(
                targetState.webClientId,
                acc.email
              );
              if (silent && silent.email === acc.email.toLowerCase()) {
                activeAccount = {
                  ...acc,
                  accessToken: silent.accessToken,
                  expiresAt: silent.expiresAt,
                  error: null
                };
              } else {
                const msg = 'Session expired — tap Reconnect';
                updatedAccounts[idx] = { ...acc, error: msg };
                errors.push(`${acc.email}: ${msg}`);
                return;
              }
            }
            try {
              const calendars = await listGoogleCalendars(
                activeAccount.accessToken,
                activeAccount.email
              );
              let selected = activeAccount.selectedCalendarIds;
              if (selected.length === 1 && selected[0] === 'primary' && calendars.length > 0) {
                const prim = calendars.find((c) => c.primary);
                if (prim) selected = [prim.id];
              }
              const evs = await fetchGoogleEvents(
                activeAccount.accessToken,
                calendars,
                selected,
                timeMin,
                timeMax,
                activeAccount.email
              );
              eventLists.push(evs);
              updatedAccounts[idx] = {
                ...activeAccount,
                calendars,
                selectedCalendarIds: selected,
                lastSyncedAt: Date.now(),
                error: null
              };
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              updatedAccounts[idx] = { ...activeAccount, error: msg };
              errors.push(`${activeAccount.email}: ${msg}`);
            }
          })
        );

        setRawEvents(mergeMultiAccountEvents(eventLists));
        lastSyncAtRef.current = Date.now();
        updateState((prev) => ({
          ...prev,
          accounts: prev.accounts.map(
            (existing) =>
              updatedAccounts.find(
                (u) => u.email.toLowerCase() === existing.email.toLowerCase()
              ) ?? existing
          )
        }));
        if (errors.length > 0) setSyncMsg(errors.join(' | '));
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
        if (syncPendingRef.current) {
          syncPendingRef.current = false;
          void syncNow();
        }
      }
    },
    [updateState]
  );

  useEffect(() => {
    void runRemoteUpdateCheck(false);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void runRemoteUpdateCheck(false);
        if (Date.now() - lastSyncAtRef.current >= 30_000) {
          void syncNow();
        }
      }
    };
    document.addEventListener('visibilitychange', onVis);
    const id = setInterval(() => void runRemoteUpdateCheck(false), 600_000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(id);
    };
  }, [runRemoteUpdateCheck, syncNow]);

  // Import optional #sync= payload from Desktop QR & consume Google OAuth redirect on mount
  useEffect(() => {
    let active = true;
    let initial = loadMobileState();

    const mergeSyncIntoLearning = (
      learning: LearningState,
      payload: MobileSyncPayload
    ): LearningState => {
      const nextSeries = { ...learning.series };
      const nowTs = Date.now();
      for (const s of payload.vipSeries) {
        const prevEntry = nextSeries[s.key];
        nextSeries[s.key] = {
          key: s.key,
          label: prevEntry?.label || s.label,
          joinedCount: prevEntry?.joinedCount ?? 0,
          skippedCount: prevEntry?.skippedCount ?? 0,
          lateCount: prevEntry?.lateCount ?? 0,
          emaLateSeconds: prevEntry?.emaLateSeconds ?? 0,
          lastUpdated: nowTs,
          pin: 'vip'
        };
      }
      for (const s of payload.mutedSeries) {
        const prevEntry = nextSeries[s.key];
        nextSeries[s.key] = {
          key: s.key,
          label: prevEntry?.label || s.label,
          joinedCount: prevEntry?.joinedCount ?? 0,
          skippedCount: prevEntry?.skippedCount ?? 0,
          lateCount: prevEntry?.lateCount ?? 0,
          emaLateSeconds: prevEntry?.emaLateSeconds ?? 0,
          lastUpdated: nowTs,
          pin: 'muted'
        };
      }
      const nextAttendees = { ...learning.attendees };
      for (const a of payload.vipAttendees) {
        const prevEntry = nextAttendees[a.email];
        nextAttendees[a.email] = {
          email: a.email,
          displayName: prevEntry?.displayName || a.displayName,
          joinedCount: prevEntry?.joinedCount ?? 0,
          skippedCount: prevEntry?.skippedCount ?? 0,
          pin: 'vip'
        };
      }
      return {
        ...learning,
        series: nextSeries,
        attendees: nextAttendees
      };
    };

    if (window.location.hash.includes('sync=')) {
      const synced = decodeMobileSyncPayload(window.location.hash);
      window.history.replaceState(null, '', getCanonicalRedirectUri());
      if (synced) {
        initial = {
          ...initial,
          headsUpMinutes: synced.headsUpMinutes,
          ntfyEnabled: synced.mobilePush.enabled,
          ntfyServerUrl: synced.mobilePush.serverUrl,
          ntfyTopic: synced.mobilePush.topic || initial.ntfyTopic,
          ntfyPrivacyMode: synced.mobilePush.privacyMode,
          learningByMode: {
            demo: mergeSyncIntoLearning(initial.learningByMode.demo, synced),
            google: mergeSyncIntoLearning(initial.learningByMode.google, synced)
          }
        };
        saveMobileState(initial);
        setState(initial);
        setSyncMsg(
          `Synced ${synced.vipSeries.length} VIP & ${synced.mutedSeries.length} muted rules from desktop.`
        );
      }
    }

    void consumeGoogleWebRedirect()
      .then((res) => {
        if (!active) return;
        if (res) {
          const exists = initial.accounts.findIndex((a) => a.email === res.email);
          const nextAccounts = [...initial.accounts];
          const entry: MobileGoogleAccount = {
            email: res.email,
            accessToken: res.accessToken,
            expiresAt: res.expiresAt,
            selectedCalendarIds:
              exists >= 0 ? nextAccounts[exists].selectedCalendarIds : ['primary'],
            calendars: exists >= 0 ? nextAccounts[exists].calendars : [],
            lastSyncedAt: null,
            error: null
          };
          if (exists >= 0) nextAccounts[exists] = entry;
          else nextAccounts.push(entry);

          const nextState: MobilePersistedState = {
            ...initial,
            mode: 'google',
            userEmail: res.email,
            accounts: nextAccounts
          };
          saveMobileState(nextState);
          stateRef.current = nextState;
          setState(nextState);
          setTab('accounts');
          setSyncMsg(`Connected ${res.email}!`);
          void syncNow(nextState);
        } else {
          void syncNow(initial);
        }
      })
      .catch((err) => {
        if (!active) return;
        setSyncMsg(err instanceof Error ? err.message : String(err));
        void syncNow(initial);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
      setShowInstallModal(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsStandalone(true);
      }
      setDeferredPrompt(null);
      return;
    }
    setShowInstallModal(true);
  };

  // Stable 2-minute background sync
  useEffect(() => {
    const id = setInterval(() => {
      void syncNow();
    }, 120_000);
    return () => clearInterval(id);
  }, [syncNow]);

  const activeLearning = state.learningByMode[state.mode];
  const pseudoSettings: AppSettings = useMemo(
    () => ({
      mode: state.mode,
      googleClientId: '',
      googleClientSecret: '',
      selectedCalendarIds: ['primary'],
      userEmail: state.userEmail,
      headsUpMinutes: state.headsUpMinutes,
      takeoverMinutes: 1,
      adaptiveEscalation: state.adaptiveEscalation,
      showMiniBar: false,
      miniBarWindowMinutes: 15,
      soundEnabled: state.soundEnabled,
      activitySensingEnabled: false,
      autoLaunch: false,
      morningBriefingTime: '08:45',
      morningBriefingEnabled: true,
      afternoonBriefingTime: '13:15',
      afternoonBriefingEnabled: true,
      pausedUntil: null,
      onboardingDismissed: true,
      mobilePush: {
        enabled: state.ntfyEnabled,
        serverUrl: state.ntfyServerUrl,
        topic: state.ntfyTopic,
        authToken: '',
        mode: 'away-or-high-risk',
        sendBriefings: true,
        awayThresholdSeconds: 45,
        privacyMode: state.ntfyPrivacyMode
      }
    }),
    [state]
  );

  const userEmails = useMemo(
    () =>
      state.mode === 'google' && state.accounts.length > 0
        ? state.accounts.map((a) => a.email)
        : [state.userEmail],
    [state.mode, state.accounts, state.userEmail]
  );

  const meetings = useMemo(
    () =>
      enrichEvents(
        rawEvents,
        MOBILE_ACTIVITY,
        activeLearning,
        pseudoSettings,
        state.eventActions,
        nowMs,
        userEmails
      ),
    [rawEvents, activeLearning, pseudoSettings, state.eventActions, nowMs, userEmails]
  );

  const nextMeeting = useMemo(() => getNextActionableMeeting(meetings), [meetings]);
  const todayMeetings = useMemo(
    () => meetings.filter((m) => isToday(m.startIso, nowMs)),
    [meetings, nowMs]
  );
  const activeTodayMeetings = useMemo(
    () => todayMeetings.filter((m) => m.status !== 'ended'),
    [todayMeetings]
  );
  const endedTodayMeetings = useMemo(
    () => todayMeetings.filter((m) => m.status === 'ended'),
    [todayMeetings]
  );
  const laterMeetings = useMemo(
    () => meetings.filter((m) => !isToday(m.startIso, nowMs)),
    [meetings, nowMs]
  );

  const briefing = useMemo(
    () => buildBriefingPayload(new Date(nowMs).getHours() < 12 ? 'morning' : 'afternoon', meetings, nowMs),
    [meetings, nowMs]
  );

  // Live in-app alert banner + full-screen takeover + OS push notifications (scans all actionable events)
  const imminentAlert = useMemo(() => {
    const candidates = meetings.filter(
      (m) =>
        !m.isAllDay &&
        m.userResponseStatus !== 'declined' &&
        m.importance.pinned !== 'muted' &&
        m.userAction !== 'joined' &&
        m.userAction !== 'already-in' &&
        m.userAction !== 'skipped' &&
        (!m.snoozedUntil || m.snoozedUntil <= nowMs)
    );

    for (const m of candidates) {
      const minsLeft = (Date.parse(m.startIso) - nowMs) / 60_000;
      const minWindow = m.snoozeCount > 0 && nowMs < Date.parse(m.endIso) ? -10 : -3;
      const allowTakeover = m.importance.tier !== 'low' || m.importance.pinned === 'vip';
      if (allowTakeover && minsLeft <= m.missRisk.effectiveTakeoverMin && minsLeft >= minWindow) {
        return { meeting: m, stage: 'takeover' as const };
      }
    }

    for (const m of candidates) {
      const minsLeft = (Date.parse(m.startIso) - nowMs) / 60_000;
      const minWindow = m.snoozeCount > 0 && nowMs < Date.parse(m.endIso) ? -10 : -3;
      if (m.importance.score >= 15 && minsLeft <= m.missRisk.effectiveHeadsUpMin && minsLeft > minWindow) {
        return { meeting: m, stage: 'heads-up' as const };
      }
    }

    return null;
  }, [meetings, nowMs]);

  useEffect(() => {
    if (!imminentAlert) return;
    const key = `${imminentAlert.meeting.id}:${imminentAlert.stage}`;
    if (key !== lastAlertKey.current) {
      lastAlertKey.current = key;
      if (state.soundEnabled) playAlertChime(imminentAlert.stage);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(
          imminentAlert.stage === 'takeover' ? [250, 100, 250, 100, 350] : [180, 80, 180]
        );
      }

      const m = imminentAlert.meeting;
      const urgent = imminentAlert.stage === 'takeover';
      const title = urgent ? `STARTING NOW: ${m.title}` : `Starting soon: ${m.title}`;
      const body = `${formatTimeRange(m.startIso, m.endIso)} · Importance ${m.importance.score} · Miss risk ${m.missRisk.level.toUpperCase()}`;
      const joinUrl = m.meetingLink?.url || m.htmlLink;

      if (state.notificationsEnabled) {
        void showMobileSystemNotification({
          title,
          body,
          url: joinUrl,
          tag: `mp-${m.id}`,
          urgent
        });
      }
      if (state.ntfyEnabled && state.ntfyTopic.trim()) {
        void sendMobileNtfyNotification({
          serverUrl: state.ntfyServerUrl,
          topic: state.ntfyTopic,
          title,
          body,
          url: joinUrl,
          urgent,
          privacyMode: state.ntfyPrivacyMode
        });
      }
    }
  }, [
    imminentAlert,
    state.soundEnabled,
    state.notificationsEnabled,
    state.ntfyEnabled,
    state.ntfyServerUrl,
    state.ntfyTopic,
    state.ntfyPrivacyMode
  ]);

  const handleAction = (meeting: EnrichedMeeting, action: 'joined' | 'skipped') => {
    if (action === 'joined') {
      const safeUrl = sanitizeExternalUrl(meeting.meetingLink?.url || meeting.htmlLink);
      if (safeUrl) window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
    updateState((prev) => {
      const alreadyRecorded = prev.eventActions[meeting.id]?.action === action;
      const currentLearning = prev.learningByMode[prev.mode];
      const nextLearning = alreadyRecorded
        ? currentLearning
        : recordMeetingOutcome(
            currentLearning,
            meeting,
            action,
            meeting.importance.score,
            meeting.missRisk.score,
            Date.now()
          );
      return {
        ...prev,
        eventActions: applyMobileAction(prev.eventActions, meeting.id, action),
        learningByMode: {
          ...prev.learningByMode,
          [prev.mode]: nextLearning
        }
      };
    });
  };

  const handleSnooze = (meeting: EnrichedMeeting, minutes = 1) => {
    updateState((prev) => ({
      ...prev,
      eventActions: snoozeMobileAction(prev.eventActions, meeting.id, minutes)
    }));
  };

  const handleUndoAction = (meeting: EnrichedMeeting) => {
    updateState((prev) => ({
      ...prev,
      eventActions: clearMobileAction(prev.eventActions, meeting.id)
    }));
  };

  const handlePin = (meeting: EnrichedMeeting, target: 'vip' | 'muted') => {
    const nextPin = meeting.importance.pinned === target ? null : target;
    updateState((prev) => {
      const nextLearning = togglePin(
        prev.learningByMode[prev.mode],
        'series',
        meeting.seriesKey,
        meeting.title,
        nextPin
      );
      return {
        ...prev,
        learningByMode: {
          ...prev.learningByMode,
          [prev.mode]: nextLearning
        }
      };
    });
  };

  const totalDecisions = activeLearning.history.filter((h) => h.action !== 'skipped').length;
  const onTimeCount = activeLearning.history.filter(
    (h) => (h.action === 'joined' || h.action === 'already-in') && h.offsetSeconds <= 45
  ).length;
  const onTimeRate = totalDecisions > 0 ? Math.round((onTimeCount / totalDecisions) * 100) : 100;

  return (
    <div className="m-shell">
      <header className="m-header">
        <div className="m-brand">
          <div className="m-brand-icon">
            <Zap size={16} />
          </div>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>MeetingPulse</div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {state.mode === 'google' && state.accounts.length > 0
                ? `${state.accounts.length} Google account${state.accounts.length > 1 ? 's' : ''}`
                : 'Demo Mode'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {!isStandalone && (
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => void handleInstallClick()}
            >
              <Download size={13} />
              Install
            </button>
          )}
          <button
            className="m-btn m-btn-secondary m-btn-sm"
            onClick={() => void syncNow(state)}
            disabled={syncing}
          >
            <RefreshCw size={13} />
            {syncing ? 'Syncing' : 'Sync'}
          </button>
        </div>
      </header>

      <main className="m-content">
        {updateAvailable.available && (
          <div
            className="m-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              background:
                'linear-gradient(135deg, rgba(59, 130, 246, 0.22), rgba(168, 85, 247, 0.2))',
              borderColor: 'rgba(96, 165, 250, 0.55)'
            }}
          >
            <div>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                Update Ready (v{updateAvailable.remoteVersion ?? __MOBILE_APP_VERSION__})
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Tap to load the latest version without reinstalling
              </div>
            </div>
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => void applyMobileRemoteUpdate()}
            >
              Update Now
            </button>
          </div>
        )}

        {syncMsg && (
          <div
            className="m-card"
            style={{
              fontSize: 12.5,
              color: /error|fail|mismatch|blocked|cancelled|expired/i.test(syncMsg)
                ? '#fda4af'
                : '#93c5fd',
              borderColor: /error|fail|mismatch|blocked|cancelled|expired/i.test(syncMsg)
                ? 'rgba(244, 63, 94, 0.5)'
                : undefined,
              padding: '10px 14px'
            }}
          >
            {syncMsg}
          </div>
        )}

        {imminentAlert && (
          <div className="m-card m-alert-banner">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span className="m-badge m-badge-risk-high">
                <Bell size={11} />
                {imminentAlert.stage === 'takeover' ? 'STARTING NOW' : 'HEADS-UP'}
              </span>
              <span style={{ fontWeight: 800, fontSize: 14 }}>
                {formatCountdown(imminentAlert.meeting.startIso, nowMs).label}
              </span>
            </div>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 10 }}>
              {imminentAlert.meeting.title}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(imminentAlert.meeting.meetingLink || imminentAlert.meeting.htmlLink) && (
                <button
                  className="m-btn m-btn-danger"
                  style={{ flex: 1 }}
                  onClick={() => handleAction(imminentAlert.meeting, 'joined')}
                >
                  {imminentAlert.meeting.meetingLink
                    ? `Join ${formatProviderName(imminentAlert.meeting.meetingLink.provider)}`
                    : 'Open Event'}
                  <ExternalLink size={15} />
                </button>
              )}
              <button
                className="m-btn m-btn-secondary"
                onClick={() => handleSnooze(imminentAlert.meeting, 1)}
              >
                Snooze 1m
              </button>
              <button
                className="m-btn m-btn-ghost"
                onClick={() => handleAction(imminentAlert.meeting, 'skipped')}
              >
                Skip
              </button>
            </div>
          </div>
        )}

        {tab === 'today' && (
          <>
            {!isStandalone && !installDismissed && (
              <div
                className="m-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '11px 14px',
                  background: 'rgba(59, 130, 246, 0.12)',
                  borderColor: 'rgba(59, 130, 246, 0.35)'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700 }}>Install MeetingPulse App</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Add to your Home Screen for full-screen quick access
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  <button
                    className="m-btn m-btn-primary m-btn-sm"
                    onClick={() => void handleInstallClick()}
                  >
                    <Download size={12} />
                    Install
                  </button>
                  <button
                    className="m-btn m-btn-ghost m-btn-sm"
                    onClick={() => setInstallDismissed(true)}
                    aria-label="Dismiss install banner"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {state.accounts.length === 0 && (
              <div
                className="m-card"
                style={{
                  background:
                    'linear-gradient(145deg, rgba(16, 185, 129, 0.16), rgba(59, 130, 246, 0.16))',
                  borderColor: 'rgba(16, 185, 129, 0.4)'
                }}
              >
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  Connect your Google Calendar
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
                  Sign in in one tap to see your work &amp; personal calendars on your phone.
                </div>
                <button
                  className="m-btn m-btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    try {
                      startGoogleWebSignIn(clientIdDraft || DEFAULT_GOOGLE_WEB_CLIENT_ID);
                    } catch (err) {
                      setSyncMsg(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  Sign in with Google
                </button>
              </div>
            )}

            {nextMeeting ? (
              <div className="m-card m-hero">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span className="m-badge m-badge-high">UP NEXT</span>
                  <span style={{ fontSize: 18, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                    {formatCountdown(nextMeeting.startIso, nowMs).label}
                  </span>
                </div>
                <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>{nextMeeting.title}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
                  {formatTimeRange(nextMeeting.startIso, nextMeeting.endIso)}
                  {nextMeeting.calendarName ? ` · ${nextMeeting.calendarName}` : ''}
                  {nextMeeting.location?.trim() && !/^https?:\/\//i.test(nextMeeting.location.trim())
                    ? ` · ${nextMeeting.location.trim()}`
                    : ''}
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                  <span className={`m-badge m-badge-${nextMeeting.importance.tier}`}>
                    Imp {nextMeeting.importance.score}
                  </span>
                  <span className={`m-badge m-badge-risk-${nextMeeting.missRisk.level}`}>
                    Risk {nextMeeting.missRisk.score}
                  </span>
                </div>
                {(nextMeeting.meetingLink || nextMeeting.htmlLink) && (
                  <button
                    className="m-btn m-btn-primary"
                    style={{ width: '100%' }}
                    onClick={() => handleAction(nextMeeting, 'joined')}
                  >
                    {nextMeeting.meetingLink
                      ? `Join ${formatProviderName(nextMeeting.meetingLink.provider)}`
                      : 'Open Calendar Event'}
                    <ExternalLink size={15} />
                  </button>
                )}
              </div>
            ) : (
              <div className="m-card" style={{ textAlign: 'center', padding: 24, color: 'var(--text-secondary)' }}>
                Clear schedule ahead
              </div>
            )}

            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-secondary)', marginTop: 4 }}>
              REMAINING TODAY ({activeTodayMeetings.length})
            </div>
            {activeTodayMeetings.length === 0 ? (
              <div className="m-card" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                No remaining meetings today.
              </div>
            ) : (
              activeTodayMeetings.map((m) => (
                <MobileMeetingCard
                  key={m.id}
                  meeting={m}
                  nowMs={nowMs}
                  onJoin={() => handleAction(m, 'joined')}
                  onSkip={() => handleAction(m, 'skipped')}
                  onUndo={() => handleUndoAction(m)}
                  onPin={(p) => handlePin(m, p)}
                />
              ))
            )}

            {endedTodayMeetings.length > 0 && (
              <details style={{ marginTop: 4 }}>
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    marginBottom: 8
                  }}
                >
                  Earlier Today ({endedTodayMeetings.length} ended)
                </summary>
                {endedTodayMeetings.map((m) => (
                  <MobileMeetingCard
                    key={m.id}
                    meeting={m}
                    nowMs={nowMs}
                    onJoin={() => handleAction(m, 'joined')}
                    onSkip={() => handleAction(m, 'skipped')}
                    onUndo={() => handleUndoAction(m)}
                    onPin={(p) => handlePin(m, p)}
                  />
                ))}
              </details>
            )}

            {laterMeetings.length > 0 && (
              <>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-secondary)', marginTop: 4 }}>
                  UPCOMING ({laterMeetings.length})
                </div>
                {laterMeetings.map((m) => (
                  <MobileMeetingCard
                    key={m.id}
                    meeting={m}
                    nowMs={nowMs}
                    onJoin={() => handleAction(m, 'joined')}
                    onSkip={() => handleAction(m, 'skipped')}
                    onUndo={() => handleUndoAction(m)}
                    onPin={(p) => handlePin(m, p)}
                  />
                ))}
              </>
            )}
          </>
        )}

        {tab === 'briefing' && (
          <>
            <div className="m-card">
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 10 }}>
                {briefing.period === 'morning' ? 'Morning Briefing' : 'Afternoon Check-In'}
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
                <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Remaining</div>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{briefing.stats.total}</div>
                </div>
                <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Priority</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: '#c084fc' }}>
                    {briefing.stats.highImportance}
                  </div>
                </div>
                <div style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>High Risk</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: '#fda4af' }}>
                    {briefing.stats.highRisk}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: '#6ee7b7' }}>
                <Coffee size={15} />
                <span>Next focus: {briefing.stats.nextFreeWindowLabel}</span>
              </div>
            </div>

            {briefing.meetings.map((m) => (
              <MobileMeetingCard
                key={m.id}
                meeting={m}
                nowMs={nowMs}
                onJoin={() => handleAction(m, 'joined')}
                onSkip={() => handleAction(m, 'skipped')}
                onUndo={() => handleUndoAction(m)}
                onPin={(p) => handlePin(m, p)}
              />
            ))}
          </>
        )}

        {tab === 'insights' && (
          <>
            <div className="m-card">
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 10 }}>Mobile Learning Stats</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div style={{ background: 'var(--bg-base)', padding: 12, borderRadius: 10 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>On-Time Rate</div>
                  <div style={{ fontSize: 22, fontWeight: 700, color: '#6ee7b7' }}>{onTimeRate}%</div>
                </div>
                <div style={{ background: 'var(--bg-base)', padding: 12, borderRadius: 10 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Tracked Decisions</div>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{activeLearning.history.length}</div>
                </div>
              </div>
            </div>

            <div className="m-card">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
                Mobile Notifications &amp; Takeover
              </h3>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
                Mobile OSes restrict apps from popping over other apps when locked—use OS push notifications below (works on lock screen!) plus full-screen takeover while MeetingPulse is open.
              </p>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingBottom: 10,
                  borderBottom: '1px solid var(--border)',
                  marginBottom: 10
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>Sound &amp; Vibration</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Chime &amp; vibrate on heads-up and takeover
                  </div>
                </div>
                <button
                  className={`m-switch ${state.soundEnabled ? 'on' : ''}`}
                  onClick={() => updateState((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }))}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingBottom: 10,
                  borderBottom: '1px solid var(--border)',
                  marginBottom: 10
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>Device Notifications</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Status: <strong>{notifPermission}</strong>
                    {notifPermission === 'unsupported' && isIos
                      ? ' (install to Home Screen on iOS)'
                      : ''}
                  </div>
                </div>
                {notifPermission === 'granted' ? (
                  <button
                    className={`m-switch ${state.notificationsEnabled ? 'on' : ''}`}
                    onClick={() =>
                      updateState((prev) => ({
                        ...prev,
                        notificationsEnabled: !prev.notificationsEnabled
                      }))
                    }
                  />
                ) : (
                  <button
                    className="m-btn m-btn-primary m-btn-sm"
                    onClick={async () => {
                      const next = await requestMobileNotificationPermission();
                      setNotifPermission(next);
                      if (next === 'granted') {
                        updateState((prev) => ({ ...prev, notificationsEnabled: true }));
                      }
                    }}
                  >
                    Enable
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  onClick={async () => {
                    const res = await showMobileSystemNotification({
                      title: 'MeetingPulse Mobile Test',
                      body: 'Tap to join or open your meeting!',
                      url: nextMeeting?.meetingLink?.url,
                      urgent: true
                    });
                    if (!res.ok && res.error) setNtfyTestMsg(res.error);
                    else setNtfyTestMsg('Notification dispatched!');
                  }}
                >
                  <Bell size={13} />
                  Test Notification
                </button>
                <button
                  className="m-btn m-btn-danger m-btn-sm"
                  onClick={() => {
                    const target =
                      nextMeeting ||
                      meetings.find(
                        (m) =>
                          !m.isAllDay &&
                          m.importance.pinned !== 'muted' &&
                          m.userResponseStatus !== 'declined'
                      ) ||
                      meetings[0];
                    if (target) setTestTakeoverMeeting(target);
                  }}
                >
                  Test Takeover Popup
                </button>
              </div>
            </div>

            <div className="m-card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 6
                }}
              >
                <h3 style={{ fontSize: 15, fontWeight: 700 }}>Background Push via ntfy</h3>
                <button
                  className={`m-switch ${state.ntfyEnabled ? 'on' : ''}`}
                  onClick={() =>
                    updateState((prev) => ({ ...prev, ntfyEnabled: !prev.ntfyEnabled }))
                  }
                />
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                For guaranteed lock-screen pushes even when your phone browser is closed, pair the same private <code>mp-...</code> topic from your desktop <strong>Mobile Companion</strong> tab (or send pushes directly from here).
              </p>

              <input
                className="m-input"
                style={{ marginBottom: 8 }}
                value={state.ntfyTopic}
                onChange={(e) =>
                  updateState((prev) => ({ ...prev, ntfyTopic: e.target.value.trim() }))
                }
                placeholder="mp-your-private-topic"
              />

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 0',
                  borderTop: '1px solid var(--border)',
                  borderBottom: '1px solid var(--border)',
                  marginBottom: 10
                }}
              >
                <div style={{ paddingRight: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Lock size={12} color="#93c5fd" />
                    Privacy Mode (Hide Titles &amp; Links)
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    Sends generic &ldquo;Upcoming meeting&rdquo; pushes to ntfy
                  </div>
                </div>
                <button
                  className={`m-switch ${state.ntfyPrivacyMode ? 'on' : ''}`}
                  onClick={() =>
                    updateState((prev) => ({ ...prev, ntfyPrivacyMode: !prev.ntfyPrivacyMode }))
                  }
                />
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  disabled={!state.ntfyTopic.trim()}
                  onClick={async () => {
                    setNtfyTestMsg('Sending test ntfy push...');
                    const res = await sendMobileNtfyNotification({
                      serverUrl: state.ntfyServerUrl,
                      topic: state.ntfyTopic,
                      title: 'MeetingPulse Mobile Push Test',
                      body: 'Push notifications are working on your phone!',
                      url: nextMeeting?.meetingLink?.url,
                      urgent: true,
                      privacyMode: state.ntfyPrivacyMode
                    });
                    setNtfyTestMsg(res.ok ? 'Push sent via ntfy!' : `Error: ${res.error}`);
                  }}
                >
                  Send Test ntfy Push
                </button>
                {ntfyTestMsg && (
                  <span style={{ fontSize: 12, color: '#93c5fd' }}>{ntfyTestMsg}</span>
                )}
              </div>
            </div>

            <div className="m-card">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  marginBottom: 6
                }}
              >
                <div>
                  <h3 style={{ fontSize: 15, fontWeight: 700 }}>Remote App Updates</h3>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Installed v{__MOBILE_APP_VERSION__} · Build {__MOBILE_BUILD_ID__.slice(0, 16).replace('T', ' ')}
                  </div>
                </div>
                {updateAvailable.available ? (
                  <button
                    className="m-btn m-btn-primary m-btn-sm"
                    onClick={() => void applyMobileRemoteUpdate()}
                  >
                    Update Now
                  </button>
                ) : (
                  <button
                    className="m-btn m-btn-secondary m-btn-sm"
                    disabled={updateAvailable.checking}
                    onClick={() => void runRemoteUpdateCheck(true)}
                  >
                    <RefreshCw size={12} />
                    {updateAvailable.checking ? 'Checking' : 'Check Updates'}
                  </button>
                )}
              </div>
              {updateAvailable.message && (
                <div style={{ fontSize: 12, color: '#93c5fd', marginTop: 4 }}>
                  {updateAvailable.message}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'accounts' && (
          <>
            <div className="m-card">
              <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>Google Calendar Accounts</h2>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
                Connect both your work Google Workspace account and personal @gmail.com account directly on your phone.
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="m-btn m-btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    try {
                      startGoogleWebSignIn(clientIdDraft || DEFAULT_GOOGLE_WEB_CLIENT_ID);
                    } catch (err) {
                      setSyncMsg(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  {state.accounts.length > 0 ? '+ Add Google Account' : 'Sign in with Google'}
                </button>
                <button
                  className="m-btn m-btn-secondary m-btn-sm"
                  onClick={() => {
                    const nextMode = state.mode === 'demo' && state.accounts.length > 0 ? 'google' : 'demo';
                    const nextState: MobilePersistedState = { ...state, mode: nextMode };
                    updateState(() => nextState);
                    void syncNow(nextState);
                  }}
                >
                  {state.mode === 'demo' ? 'Switch to Google' : 'Demo Mode'}
                </button>
              </div>

              <details style={{ marginTop: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Advanced: Custom Web Client ID (built-in active)
                </summary>
                <div style={{ marginTop: 10 }}>
                  <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}>
                    Google Web OAuth Client ID
                  </label>
                  <input
                    className="m-input"
                    value={clientIdDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      setClientIdDraft(val);
                      updateState((prev) => ({
                        ...prev,
                        webClientId: val.trim() || DEFAULT_GOOGLE_WEB_CLIENT_ID
                      }));
                    }}
                    placeholder={DEFAULT_GOOGLE_WEB_CLIENT_ID}
                  />
                  <div style={{ fontSize: 11.5, marginTop: 8 }}>
                    Origin: <code>{window.location.origin}</code> · Redirect:{' '}
                    <code>{getCanonicalRedirectUri()}</code>
                  </div>
                </div>
              </details>
            </div>

            {state.accounts.map((acc) => (
              <div key={acc.email} className="m-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>{acc.email}</div>
                    <div style={{ fontSize: 11.5, color: acc.error ? '#fda4af' : 'var(--text-secondary)' }}>
                      {acc.error || `${acc.selectedCalendarIds.length} of ${acc.calendars.length} calendars selected`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="m-btn m-btn-secondary m-btn-sm"
                      onClick={() => startGoogleWebSignIn(clientIdDraft, { loginHint: acc.email })}
                    >
                      Reconnect
                    </button>
                    <button
                      className="m-btn m-btn-ghost m-btn-sm"
                      onClick={() => {
                        const remaining = state.accounts.filter((a) => a.email !== acc.email);
                        const nextState: MobilePersistedState = {
                          ...state,
                          accounts: remaining,
                          mode: remaining.length === 0 ? 'demo' : state.mode
                        };
                        updateState(() => nextState);
                        void syncNow(nextState);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                {acc.calendars.map((cal) => {
                  const checked = acc.selectedCalendarIds.includes(cal.id);
                  return (
                    <div
                      key={cal.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 0',
                        borderTop: '1px solid var(--border)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: '50%',
                            background: cal.backgroundColor || '#3b82f6'
                          }}
                        />
                        <span style={{ fontSize: 13 }}>{cal.summary}</span>
                      </div>
                      <button
                        className={`m-switch ${checked ? 'on' : ''}`}
                        onClick={() => {
                          const nextIds = checked
                            ? acc.selectedCalendarIds.filter((id) => id !== cal.id)
                            : [...acc.selectedCalendarIds, cal.id];
                          const nextAccounts = state.accounts.map((a) =>
                            a.email === acc.email ? { ...a, selectedCalendarIds: nextIds } : a
                          );
                          const nextState = { ...state, accounts: nextAccounts };
                          updateState(() => nextState);
                          void syncNow(nextState);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            ))}
          </>
        )}
      </main>

      {(testTakeoverMeeting || imminentAlert?.stage === 'takeover') && (
        (() => {
          const m = testTakeoverMeeting || imminentAlert!.meeting;
          const isTest = Boolean(testTakeoverMeeting);
          const countdown = formatCountdown(m.startIso, nowMs);
          return (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 60,
                background: 'rgba(4, 7, 15, 0.92)',
                backdropFilter: 'blur(14px)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                padding: 20
              }}
            >
              <div
                className="m-card"
                style={{
                  maxWidth: 460,
                  width: '100%',
                  margin: '0 auto',
                  padding: 22,
                  background: 'linear-gradient(160deg, #131c31, #0d1424)',
                  borderColor: 'rgba(244, 63, 94, 0.65)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="m-badge m-badge-risk-high">
                    <Bell size={11} />
                    {isTest ? 'TEST TAKEOVER' : 'MEETING STARTING'}
                  </span>
                  <span className={`m-badge m-badge-${m.importance.tier}`}>
                    Imp {m.importance.score}
                  </span>
                </div>

                <div
                  style={{
                    fontSize: 32,
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                    color: countdown.isLate ? '#fda4af' : '#f8fafc'
                  }}
                >
                  {countdown.isLate ? countdown.label.toUpperCase() : `Starts ${countdown.label}`}
                </div>

                <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>{m.title}</div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  {formatTimeRange(m.startIso, m.endIso)}
                  {m.calendarName ? ` · ${m.calendarName}` : ''}
                </div>

                <button
                  className="m-btn m-btn-danger"
                  style={{ width: '100%', padding: '14px 16px', fontSize: 16 }}
                  onClick={() => {
                    if (isTest) {
                      setTestTakeoverMeeting(null);
                    } else {
                      handleAction(m, 'joined');
                    }
                  }}
                >
                  Join {formatProviderName(m.meetingLink?.provider)} Now
                  <ExternalLink size={16} />
                </button>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="m-btn m-btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      if (isTest) {
                        setTestTakeoverMeeting(null);
                      } else {
                        handleSnooze(m, 1);
                      }
                    }}
                  >
                    Snooze 1m
                  </button>
                  <button
                    className="m-btn m-btn-ghost"
                    onClick={() => {
                      if (isTest) {
                        setTestTakeoverMeeting(null);
                      } else {
                        handleAction(m, 'skipped');
                      }
                    }}
                  >
                    Skip
                  </button>
                </div>
              </div>
            </div>
          );
        })()
      )}

      {showInstallModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 50,
            background: 'rgba(4, 7, 15, 0.8)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: 16
          }}
          onClick={() => setShowInstallModal(false)}
        >
          <div
            className="m-card"
            style={{ width: '100%', maxWidth: 460, padding: 20, marginBottom: 'env(safe-area-inset-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Install MeetingPulse on Your Phone</h3>
              <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => setShowInstallModal(false)}>
                <X size={16} />
              </button>
            </div>
            {isIos ? (
              <ol style={{ paddingLeft: 20, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                <li>
                  Tap the <strong style={{ color: 'var(--text-primary)' }}>Share</strong> button (<Share size={13} style={{ verticalAlign: 'middle' }} />) at the bottom of Safari.
                </li>
                <li>
                  Scroll down and tap <strong style={{ color: 'var(--text-primary)' }}>Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong style={{ color: 'var(--text-primary)' }}>Add</strong> in the top-right corner.
                </li>
              </ol>
            ) : (
              <ol style={{ paddingLeft: 20, fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                <li>
                  Tap the browser menu (<strong style={{ color: 'var(--text-primary)' }}>⋮</strong>) in the top-right corner of Chrome.
                </li>
                <li>
                  Tap <strong style={{ color: 'var(--text-primary)' }}>Add to Home screen</strong> or <strong style={{ color: 'var(--text-primary)' }}>Install app</strong>.
                </li>
                <li>
                  Confirm <strong style={{ color: 'var(--text-primary)' }}>Install</strong>.
                </li>
              </ol>
            )}
            <button
              className="m-btn m-btn-primary"
              style={{ width: '100%', marginTop: 14 }}
              onClick={() => setShowInstallModal(false)}
            >
              Got it
            </button>
          </div>
        </div>
      )}

      <nav className="m-tabbar">
        <button className={`m-tab ${tab === 'today' ? 'active' : ''}`} onClick={() => setTab('today')}>
          <Calendar size={18} />
          Today
        </button>
        <button className={`m-tab ${tab === 'briefing' ? 'active' : ''}`} onClick={() => setTab('briefing')}>
          <Sparkles size={18} />
          Briefing
        </button>
        <button className={`m-tab ${tab === 'insights' ? 'active' : ''}`} onClick={() => setTab('insights')}>
          <Brain size={18} />
          Insights
        </button>
        <button className={`m-tab ${tab === 'accounts' ? 'active' : ''}`} onClick={() => setTab('accounts')}>
          <Users size={18} />
          Accounts
        </button>
      </nav>
    </div>
  );
}

function MobileMeetingCard({
  meeting,
  nowMs,
  onJoin,
  onSkip,
  onUndo,
  onPin
}: {
  meeting: EnrichedMeeting;
  nowMs: number;
  onJoin: () => void;
  onSkip: () => void;
  onUndo: () => void;
  onPin: (pin: 'vip' | 'muted') => void;
}) {
  const isMuted = meeting.importance.pinned === 'muted';
  const countdown = formatCountdown(meeting.startIso, nowMs);
  const displayLocation =
    meeting.location?.trim() && !/^https?:\/\//i.test(meeting.location.trim())
      ? meeting.location.trim()
      : undefined;

  return (
    <div className={`m-card ${isMuted || meeting.userAction === 'skipped' ? 'm-row-muted' : ''}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: '#93c5fd' }}>
          {formatTimeRange(meeting.startIso, meeting.endIso)}
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`m-btn m-btn-sm ${meeting.importance.pinned === 'vip' ? 'm-btn-primary' : 'm-btn-ghost'}`}
            onClick={() => onPin('vip')}
          >
            <Star size={13} />
          </button>
          <button
            className={`m-btn m-btn-sm ${isMuted ? 'm-btn-danger' : 'm-btn-ghost'}`}
            onClick={() => onPin('muted')}
          >
            <VolumeX size={13} />
          </button>
          {meeting.userAction && (
            <button
              className="m-btn m-btn-ghost m-btn-sm"
              title={`Undo ${meeting.userAction}`}
              onClick={onUndo}
            >
              <RotateCcw size={13} />
            </button>
          )}
          {meeting.userAction !== 'skipped' && meeting.status !== 'ended' && (
            <button className="m-btn m-btn-ghost m-btn-sm" onClick={onSkip}>
              <SkipForward size={13} />
            </button>
          )}
        </div>
      </div>

      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{meeting.title}</div>
      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
        {meeting.status === 'ended' ? 'Ended' : countdown.label}
        {meeting.calendarName ? ` · ${meeting.calendarName}` : ''}
        {displayLocation && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 6 }}>
            <MapPin size={11} />
            {displayLocation}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {isMuted ? (
            <span className="m-badge m-badge-low">Muted</span>
          ) : (
            <>
              <span className={`m-badge m-badge-${meeting.importance.tier}`}>
                Imp {meeting.importance.score}
              </span>
              <span className={`m-badge m-badge-risk-${meeting.missRisk.level}`}>
                Risk {meeting.missRisk.score}
              </span>
            </>
          )}
          {meeting.userAction && (
            <span className="m-badge m-badge-risk-low">
              <CheckCircle2 size={10} />
              {meeting.userAction}
            </span>
          )}
        </div>

        {(meeting.meetingLink || meeting.htmlLink) && (
          <button className="m-btn m-btn-secondary m-btn-sm" onClick={onJoin}>
            {meeting.meetingLink ? 'Join' : 'Open'}
            <ExternalLink size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
