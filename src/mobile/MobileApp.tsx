import { User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  Brain,
  Calendar,
  CheckCircle2,
  Coffee,
  Download,
  ExternalLink,
  MapPin,
  RefreshCw,
  RotateCcw,
  Settings,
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
import { formatBucketLabel, recordMeetingOutcome, togglePin } from '../main/learning';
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
  EnrichedMeeting
} from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import {
  attemptSilentGoogleRefresh,
  consumeGoogleWebRedirect,
  DEFAULT_GOOGLE_WEB_CLIENT_ID,
  getCanonicalRedirectUri,
  startGoogleWebSignIn
} from './googleWebAuth';
import { MobileSettingsTab } from './MobileSettingsTab';
import { decodeMobileSyncPayload } from './mobileSync';
import {
  applyMobileAction,
  clearMobileAction,
  loadMobileState,
  mergeMobileSyncPayload,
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
  showMobileSystemNotification
} from './mobileNotifications';
import {
  createCloudPushRequest,
  deleteCloudEventAction,
  registerDeviceFcmToken,
  signInFirebaseWithGoogle,
  signOutFirebase,
  subscribeCloudEventActions,
  subscribeCloudUserDoc,
  subscribeFirebaseAuth,
  subscribeForegroundFcm,
  syncCloudUpcomingMeetings,
  writeCloudEventAction,
  writeCloudUserDoc
} from './firebaseClient';

type MobileTab = 'today' | 'briefing' | 'insights' | 'accounts' | 'settings';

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
  const [notifPromptDismissed, setNotifPromptDismissed] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState<{
    available: boolean;
    remoteVersion?: string;
    message?: string;
    checking?: boolean;
  }>({ available: false });
  const [testTakeoverMeeting, setTestTakeoverMeeting] = useState<EnrichedMeeting | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [fcmStatusMsg, setFcmStatusMsg] = useState<string | null>(null);
  const applyingCloudRef = useRef(false);
  const lastCloudSyncHashRef = useRef('');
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

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);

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
        setNotifPermission(getNotificationPermissionState());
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

    if (window.location.hash.includes('sync=')) {
      const synced = decodeMobileSyncPayload(window.location.hash);
      window.history.replaceState(null, '', getCanonicalRedirectUri());
      if (synced) {
        initial = mergeMobileSyncPayload(initial, synced);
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
      takeoverMinutes: state.takeoverMinutes,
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
      pausedUntil: state.pausedUntil,
      onboardingDismissed: true,
      mobilePush: {
        enabled: state.pushEnabled,
        mode: 'away-or-high-risk',
        sendBriefings: true,
        awayThresholdSeconds: 45,
        privacyMode: state.pushPrivacyMode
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

  // Firebase Auth, Firestore live sync & Foreground FCM notifications
  useEffect(() => {
    const unsubAuth = subscribeFirebaseAuth((u) => {
      setFirebaseUser(u);
    });
    const unsubFcm = subscribeForegroundFcm((msg) => {
      if (stateRef.current.notificationsEnabled) {
        void showMobileSystemNotification({
          title: msg.title,
          body: msg.body,
          url: msg.url,
          tag: 'meetingpulse-fcm-fg',
          urgent: msg.urgent
        });
      }
    });
    return () => {
      unsubAuth();
      unsubFcm();
    };
  }, []);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) return;

    if (notifPermission === 'granted' && stateRef.current.pushEnabled) {
      void registerDeviceFcmToken(uid).then((res) => {
        if (res.ok && res.token) {
          setFcmStatusMsg('FCM device token registered');
          updateState((prev) => ({ ...prev, fcmToken: res.token || prev.fcmToken }));
        } else if (res.error) {
          setFcmStatusMsg(res.error);
        }
      });
    }

    const unsubDoc = subscribeCloudUserDoc(uid, (profile) => {
      if (!profile) return;
      applyingCloudRef.current = true;
      updateState((prev) => {
        const headsUpMinutes =
          typeof profile.headsUpMinutes === 'number'
            ? Math.min(10, Math.max(1, Math.round(profile.headsUpMinutes)))
            : prev.headsUpMinutes;
        const rawTakeover =
          typeof profile.takeoverMinutes === 'number'
            ? Math.min(5, Math.max(0, Math.round(profile.takeoverMinutes)))
            : prev.takeoverMinutes;
        const takeoverMinutes =
          headsUpMinutes > 0 ? Math.min(rawTakeover, headsUpMinutes - 1) : 0;

        const nextLearningByMode = { ...prev.learningByMode };
        if (profile.vipSeries || profile.mutedSeries || profile.vipAttendees) {
          nextLearningByMode[prev.mode] = mergeMobileSyncPayload(prev, {
            v: 1,
            headsUpMinutes,
            takeoverMinutes,
            mobilePush: {
              enabled: profile.pushEnabled ?? prev.pushEnabled,
              mode: profile.pushMode ?? 'away-or-high-risk',
              sendBriefings: profile.pushSendBriefings ?? true,
              awayThresholdSeconds: profile.pushAwayThresholdSeconds ?? 45,
              privacyMode: profile.pushPrivacyMode ?? prev.pushPrivacyMode
            },
            vipSeries: profile.vipSeries ?? [],
            mutedSeries: profile.mutedSeries ?? [],
            vipAttendees: profile.vipAttendees ?? []
          }).learningByMode[prev.mode];
        }

        return {
          ...prev,
          headsUpMinutes,
          takeoverMinutes,
          adaptiveEscalation:
            typeof profile.adaptiveEscalation === 'boolean'
              ? profile.adaptiveEscalation
              : prev.adaptiveEscalation,
          pushEnabled:
            typeof profile.pushEnabled === 'boolean' ? profile.pushEnabled : prev.pushEnabled,
          pushPrivacyMode:
            typeof profile.pushPrivacyMode === 'boolean'
              ? profile.pushPrivacyMode
              : prev.pushPrivacyMode,
          pausedUntil:
            profile.pausedUntil !== undefined ? profile.pausedUntil : prev.pausedUntil,
          learningByMode: nextLearningByMode
        };
      });
      setTimeout(() => {
        applyingCloudRef.current = false;
      }, 250);
    });

    const unsubActions = subscribeCloudEventActions(uid, (remoteActions) => {
      updateState((prev) => {
        const merged = { ...prev.eventActions };
        let changed = false;
        for (const [id, remote] of Object.entries(remoteActions)) {
          const local = merged[id];
          if (!local || (remote.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
            merged[id] = remote;
            changed = true;
          }
        }
        return changed ? { ...prev, eventActions: merged } : prev;
      });
    });

    return () => {
      unsubDoc();
      unsubActions();
    };
  }, [firebaseUser?.uid, notifPermission, updateState]);

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || state.mode !== 'google' || meetings.length === 0) return;
    const summaryHash = meetings
      .slice(0, 15)
      .map((m) => `${m.id}:${m.startIso}:${m.importance.pinned || ''}`)
      .join('|');
    if (summaryHash === lastCloudSyncHashRef.current) return;
    lastCloudSyncHashRef.current = summaryHash;
    void syncCloudUpcomingMeetings(uid, meetings).catch(() => {});
  }, [firebaseUser?.uid, state.mode, meetings]);

  const isPaused = Boolean(state.pausedUntil && state.pausedUntil > nowMs);

  // Live in-app alert banner + full-screen takeover + OS push notifications (scans all actionable events)
  const imminentAlert = useMemo(() => {
    if (isPaused) return null;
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
  }, [meetings, nowMs, isPaused]);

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
      if (firebaseUser?.uid && state.pushEnabled) {
        void createCloudPushRequest(firebaseUser.uid, {
          kind: 'alert',
          title,
          body,
          url: joinUrl,
          stage: imminentAlert.stage,
          privacyMode: state.pushPrivacyMode
        });
      }
    }
  }, [
    imminentAlert,
    state.soundEnabled,
    state.notificationsEnabled,
    state.pushEnabled,
    state.pushPrivacyMode,
    firebaseUser?.uid
  ]);

  const handleAction = (meeting: EnrichedMeeting, action: 'joined' | 'skipped') => {
    if (action === 'joined') {
      const safeUrl = sanitizeExternalUrl(meeting.meetingLink?.url || meeting.htmlLink);
      if (safeUrl) window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
    const uid = firebaseUser?.uid;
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
      const nextActions = applyMobileAction(prev.eventActions, meeting.id, action);
      if (uid && nextActions[meeting.id]) {
        void writeCloudEventAction(uid, meeting.id, nextActions[meeting.id]).catch(() => {});
      }
      return {
        ...prev,
        eventActions: nextActions,
        learningByMode: {
          ...prev.learningByMode,
          [prev.mode]: nextLearning
        }
      };
    });
  };

  const handleSnooze = (meeting: EnrichedMeeting, minutes = 1) => {
    const uid = firebaseUser?.uid;
    updateState((prev) => {
      const nextActions = snoozeMobileAction(prev.eventActions, meeting.id, minutes);
      if (uid && nextActions[meeting.id]) {
        void writeCloudEventAction(uid, meeting.id, nextActions[meeting.id]).catch(() => {});
      }
      return {
        ...prev,
        eventActions: nextActions
      };
    });
  };

  const handleUndoAction = (meeting: EnrichedMeeting) => {
    const uid = firebaseUser?.uid;
    if (uid) {
      void deleteCloudEventAction(uid, meeting.id).catch(() => {});
    }
    updateState((prev) => ({
      ...prev,
      eventActions: clearMobileAction(prev.eventActions, meeting.id)
    }));
  };

  const handlePin = (meeting: EnrichedMeeting, target: 'vip' | 'muted') => {
    const nextPin = meeting.importance.pinned === target ? null : target;
    const uid = firebaseUser?.uid;
    updateState((prev) => {
      const nextLearning = togglePin(
        prev.learningByMode[prev.mode],
        'series',
        meeting.seriesKey,
        meeting.title,
        nextPin
      );
      if (uid) {
        const vipSeries = Object.values(nextLearning.series)
          .filter((s) => s.pin === 'vip')
          .map((s) => ({ key: s.key, label: s.label }));
        const mutedSeries = Object.values(nextLearning.series)
          .filter((s) => s.pin === 'muted')
          .map((s) => ({ key: s.key, label: s.label }));
        const vipAttendees = Object.values(nextLearning.attendees)
          .filter((a) => a.pin === 'vip')
          .map((a) => ({ email: a.email, displayName: a.displayName }));
        void writeCloudUserDoc(uid, {
          vipSeries,
          mutedSeries,
          vipAttendees,
          updatedAt: Date.now()
        }).catch(() => {});
      }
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

        {isPaused && state.pausedUntil && (
          <div
            className="m-card"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              background: 'rgba(245, 158, 11, 0.14)',
              borderColor: 'rgba(245, 158, 11, 0.42)',
              padding: '10px 14px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <BellOff size={15} color="#fcd34d" />
              <span>
                <strong>Alerts paused</strong> until{' '}
                {new Date(state.pausedUntil).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </span>
            </div>
            <button
              className="m-btn m-btn-primary m-btn-sm"
              onClick={() => updateState((prev) => ({ ...prev, pausedUntil: null }))}
            >
              Resume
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

            {!notifPromptDismissed &&
              (notifPermission === 'default' || notifPermission === 'denied') && (
                <div
                  className="m-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '11px 14px',
                    background:
                      notifPermission === 'denied'
                        ? 'rgba(244, 63, 94, 0.1)'
                        : 'rgba(139, 92, 246, 0.14)',
                    borderColor:
                      notifPermission === 'denied'
                        ? 'rgba(244, 63, 94, 0.4)'
                        : 'rgba(139, 92, 246, 0.4)'
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                      {notifPermission === 'denied'
                        ? 'Notifications are blocked'
                        : 'Enable meeting notifications'}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {notifPermission === 'denied'
                        ? 'Allow notifications for MeetingPulse in Android/Chrome app settings to receive alerts.'
                        : 'Get lock-screen & status-bar alerts before meetings start.'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    {notifPermission === 'default' && (
                      <button
                        className="m-btn m-btn-primary m-btn-sm"
                        onClick={async () => {
                          const next = await requestMobileNotificationPermission();
                          setNotifPermission(next);
                          if (next === 'granted') {
                            updateState((prev) => ({ ...prev, notificationsEnabled: true }));
                            setSyncMsg('Meeting notifications enabled!');
                          }
                        }}
                      >
                        <Bell size={12} />
                        Enable
                      </button>
                    )}
                    <button
                      className="m-btn m-btn-ghost m-btn-sm"
                      onClick={() => setNotifPromptDismissed(true)}
                      aria-label="Dismiss notification prompt"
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
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Time-of-Day Lateness</h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {(['early-morning', 'late-morning', 'early-afternoon', 'late-afternoon'] as const).map(
                  (slot) => {
                    const stats = activeLearning.timeSlots[slot] ?? {
                      totalEvents: 0,
                      lateCount: 0,
                      missedCount: 0,
                      emaLateSeconds: 0
                    };
                    const latePct =
                      stats.totalEvents > 0
                        ? Math.round(((stats.lateCount + stats.missedCount) / stats.totalEvents) * 100)
                        : 0;
                    return (
                      <div key={slot} style={{ background: 'var(--bg-base)', padding: 10, borderRadius: 10 }}>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 2 }}>
                          {formatBucketLabel(slot)}
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>{latePct}% late</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {stats.totalEvents} events · EMA {stats.emaLateSeconds}s
                        </div>
                      </div>
                    );
                  }
                )}
              </div>
            </div>

            <div className="m-card">
              <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Pinned VIP &amp; Muted Series</h3>
              {Object.values(activeLearning.series).filter((s) => s.pin).length === 0 ? (
                <p style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  No pinned series yet. Tap ★ or 🔇 on any meeting card (or import from Desktop Settings).
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {Object.values(activeLearning.series)
                    .filter((s) => s.pin)
                    .map((s) => (
                      <div
                        key={s.key}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '8px 10px',
                          borderRadius: 10,
                          background: 'var(--bg-base)'
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {s.label}
                          </div>
                          <span className={`m-badge ${s.pin === 'vip' ? 'm-badge-vip' : 'm-badge-low'}`}>
                            {s.pin?.toUpperCase()}
                          </span>
                        </div>
                        <button
                          className="m-btn m-btn-ghost m-btn-sm"
                          onClick={() =>
                            updateState((prev) => ({
                              ...prev,
                              learningByMode: {
                                ...prev.learningByMode,
                                [prev.mode]: togglePin(
                                  prev.learningByMode[prev.mode],
                                  'series',
                                  s.key,
                                  s.label,
                                  null
                                )
                              }
                            }))
                          }
                        >
                          Unpin
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {activeLearning.history.length > 0 && (
              <div className="m-card">
                <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Recent Join Log</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {activeLearning.history.slice(0, 8).map((h) => (
                    <div
                      key={h.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 0',
                        borderTop: '1px solid var(--border)'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {h.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {new Date(h.actionAtIso).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <span className="m-badge m-badge-normal">{h.action}</span>
                        <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          {h.offsetSeconds > 0 ? `+${h.offsetSeconds}s` : `${h.offsetSeconds}s`}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="m-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>App Version, Push &amp; Admin</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Currently v{__MOBILE_APP_VERSION__}
                </div>
              </div>
              <button className="m-btn m-btn-secondary m-btn-sm" onClick={() => setTab('settings')}>
                <Settings size={13} />
                Open Settings
              </button>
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
                  <div style={{ fontSize: 11.5, marginTop: 8, wordBreak: 'break-all' }}>
                    Origin: <code>{window.location.origin}</code> · Redirect:{' '}
                    <code>{getCanonicalRedirectUri()}</code>
                  </div>
                </div>
              </details>
            </div>

            {state.accounts.map((acc) => (
              <div key={acc.email} className="m-card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginBottom: 8
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                    <div style={{ fontSize: 14, fontWeight: 700, overflowWrap: 'anywhere' }}>
                      {acc.email}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: acc.error ? '#fda4af' : 'var(--text-secondary)',
                        overflowWrap: 'anywhere'
                      }}
                    >
                      {acc.error || `${acc.selectedCalendarIds.length} of ${acc.calendars.length} calendars selected`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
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
                        gap: 10,
                        padding: '8px 0',
                        borderTop: '1px solid var(--border)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: '50%',
                            background: cal.backgroundColor || '#3b82f6',
                            flexShrink: 0
                          }}
                        />
                        <span style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{cal.summary}</span>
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

        {tab === 'settings' && (
          <MobileSettingsTab
            state={state}
            nowMs={nowMs}
            isStandalone={isStandalone}
            isIos={isIos}
            notifPermission={notifPermission}
            setNotifPermission={setNotifPermission}
            updateAvailable={updateAvailable}
            onRunRemoteUpdateCheck={runRemoteUpdateCheck}
            onInstallClick={handleInstallClick}
            onUpdateState={(updater) => {
              const uid = firebaseUser?.uid;
              updateState((prev) => {
                const next = updater(prev);
                if (uid && !applyingCloudRef.current) {
                  void writeCloudUserDoc(uid, {
                    headsUpMinutes: next.headsUpMinutes,
                    takeoverMinutes: next.takeoverMinutes,
                    adaptiveEscalation: next.adaptiveEscalation,
                    pushEnabled: next.pushEnabled,
                    pushPrivacyMode: next.pushPrivacyMode,
                    pausedUntil: next.pausedUntil,
                    updatedAt: Date.now()
                  }).catch(() => {});
                }
                return next;
              });
            }}
            onSyncNow={() => syncNow()}
            syncing={syncing}
            nextMeeting={nextMeeting}
            meetings={meetings}
            onTestTakeover={(target) => setTestTakeoverMeeting(target)}
            firebaseUserEmail={firebaseUser?.email ?? null}
            fcmStatusMsg={fcmStatusMsg}
            onFirebaseSignIn={async () => {
              try {
                const user = await signInFirebaseWithGoogle();
                setFirebaseUser(user);
                setFcmStatusMsg(`Signed in as ${user.email || 'Google user'}`);
              } catch (err) {
                setFcmStatusMsg(err instanceof Error ? err.message : String(err));
              }
            }}
            onFirebaseSignOut={async () => {
              await signOutFirebase();
              setFirebaseUser(null);
              setFcmStatusMsg('Signed out of Cloud Sync');
            }}
            onRegisterFcm={async () => {
              if (!firebaseUser?.uid) return;
              const perm =
                notifPermission === 'granted'
                  ? 'granted'
                  : await requestMobileNotificationPermission();
              setNotifPermission(perm);
              if (perm !== 'granted') {
                setFcmStatusMsg('Please allow browser notifications first.');
                return;
              }
              const res = await registerDeviceFcmToken(firebaseUser.uid);
              if (res.ok && res.token) {
                updateState((prev) => ({ ...prev, fcmToken: res.token || prev.fcmToken, pushEnabled: true }));
                setFcmStatusMsg('FCM device token saved to Firestore!');
              } else {
                setFcmStatusMsg(res.error || 'Could not register FCM token.');
              }
            }}
            onSendCloudPushTest={async () => {
              if (!firebaseUser?.uid) {
                return { ok: false, error: 'Sign in with Cloud Sync first.' };
              }
              return createCloudPushRequest(firebaseUser.uid, {
                kind: 'test',
                title: 'MeetingPulse Cloud Push Test',
                body: 'Firebase Cloud Messaging is working on your device!',
                url: nextMeeting?.meetingLink?.url || window.location.origin,
                stage: 'test',
                privacyMode: state.pushPrivacyMode
              });
            }}
          />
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
        <button
          className={`m-tab ${tab === 'settings' ? 'active' : ''}`}
          style={{ position: 'relative' }}
          onClick={() => setTab('settings')}
        >
          <Settings size={18} />
          Settings
          {updateAvailable.available && (
            <span
              style={{
                position: 'absolute',
                top: 5,
                right: '24%',
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: '#60a5fa'
              }}
            />
          )}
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
