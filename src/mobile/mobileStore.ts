import {
  CalendarOption,
  LearningState,
  MeetingUserAction,
  MobileSyncPayload
} from '../shared/types';
import { DEFAULT_GOOGLE_WEB_CLIENT_ID } from './googleWebAuth';
import { createDefaultLearningState, EventActionState } from './mobileDefaults';

const STORAGE_KEY = 'meetingpulse_mobile_state_v1';

export interface MobileGoogleAccount {
  email: string;
  accessToken: string;
  expiresAt: number;
  selectedCalendarIds: string[];
  calendars: CalendarOption[];
  lastSyncedAt: number | null;
  error: string | null;
}

export interface MobilePersistedState {
  mode: 'demo' | 'google';
  webClientId: string;
  userEmail: string;
  accounts: MobileGoogleAccount[];
  learningByMode: {
    demo: LearningState;
    google: LearningState;
  };
  eventActions: Record<string, EventActionState>;
  soundEnabled: boolean;
  notificationsEnabled: boolean;
  ntfyEnabled: boolean;
  ntfyServerUrl: string;
  ntfyTopic: string;
  ntfyPrivacyMode: boolean;
  headsUpMinutes: number;
  takeoverMinutes: number;
  adaptiveEscalation: boolean;
  pausedUntil: number | null;
}

export function loadMobileState(): MobilePersistedState {
  const fallback: MobilePersistedState = {
    mode: 'demo',
    webClientId: DEFAULT_GOOGLE_WEB_CLIENT_ID,
    userEmail: 'alex.morgan@acme-workspace.com',
    accounts: [],
    learningByMode: {
      demo: createDefaultLearningState(true),
      google: createDefaultLearningState(false)
    },
    eventActions: {},
    soundEnabled: true,
    notificationsEnabled: true,
    ntfyEnabled: false,
    ntfyServerUrl: 'https://ntfy.sh',
    ntfyTopic: '',
    ntfyPrivacyMode: false,
    headsUpMinutes: 3,
    takeoverMinutes: 1,
    adaptiveEscalation: true,
    pausedUntil: null
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MobilePersistedState>;
    const headsUpMinutes =
      typeof parsed.headsUpMinutes === 'number' && Number.isFinite(parsed.headsUpMinutes)
        ? Math.min(10, Math.max(1, Math.round(parsed.headsUpMinutes)))
        : fallback.headsUpMinutes;
    const rawTakeover =
      typeof parsed.takeoverMinutes === 'number' && Number.isFinite(parsed.takeoverMinutes)
        ? Math.min(5, Math.max(0, Math.round(parsed.takeoverMinutes)))
        : fallback.takeoverMinutes;
    const takeoverMinutes =
      headsUpMinutes > 0 ? Math.min(rawTakeover, headsUpMinutes - 1) : 0;

    return {
      ...fallback,
      ...parsed,
      webClientId: parsed.webClientId?.trim() || DEFAULT_GOOGLE_WEB_CLIENT_ID,
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      learningByMode: {
        demo: parsed.learningByMode?.demo ?? fallback.learningByMode.demo,
        google: parsed.learningByMode?.google ?? fallback.learningByMode.google
      },
      eventActions: parsed.eventActions ?? {},
      headsUpMinutes,
      takeoverMinutes,
      pausedUntil:
        typeof parsed.pausedUntil === 'number' && parsed.pausedUntil > Date.now()
          ? parsed.pausedUntil
          : null
    };
  } catch {
    return fallback;
  }
}

export function saveMobileState(state: MobilePersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function pruneOldMobileActions(
  actions: Record<string, EventActionState>
): Record<string, EventActionState> {
  const entries = Object.entries(actions);
  if (entries.length <= 250) return actions;
  entries.sort((a, b) => (a[1].updatedAt ?? 0) - (b[1].updatedAt ?? 0));
  const kept = entries.slice(entries.length - 200);
  return Object.fromEntries(kept);
}

export function applyMobileAction(
  prev: Record<string, EventActionState>,
  eventId: string,
  action: MeetingUserAction
): Record<string, EventActionState> {
  const existing = prev[eventId] ?? { snoozeCount: 0 };
  return pruneOldMobileActions({
    ...prev,
    [eventId]: {
      ...existing,
      action,
      snoozedUntil: undefined,
      updatedAt: Date.now()
    }
  });
}

export function snoozeMobileAction(
  prev: Record<string, EventActionState>,
  eventId: string,
  minutes: number,
  nowMs = Date.now()
): Record<string, EventActionState> {
  const existing = prev[eventId] ?? { snoozeCount: 0 };
  return pruneOldMobileActions({
    ...prev,
    [eventId]: {
      ...existing,
      snoozedUntil: nowMs + Math.max(1, minutes) * 60_000,
      snoozeCount: existing.snoozeCount + 1,
      updatedAt: nowMs
    }
  });
}

export function clearMobileAction(
  prev: Record<string, EventActionState>,
  eventId: string
): Record<string, EventActionState> {
  if (!prev[eventId]) return prev;
  const next = { ...prev };
  delete next[eventId];
  return next;
}

function mergeSyncIntoLearning(
  learning: LearningState,
  payload: MobileSyncPayload
): LearningState {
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
}

export function mergeMobileSyncPayload(
  prev: MobilePersistedState,
  payload: MobileSyncPayload
): MobilePersistedState {
  const headsUpMinutes = Math.min(10, Math.max(1, Math.round(payload.headsUpMinutes || 3)));
  const takeoverMinutes =
    headsUpMinutes > 0
      ? Math.min(Math.max(0, Math.round(payload.takeoverMinutes ?? 1)), headsUpMinutes - 1)
      : 0;

  return {
    ...prev,
    headsUpMinutes,
    takeoverMinutes,
    ntfyEnabled: payload.mobilePush.enabled,
    ntfyServerUrl: payload.mobilePush.serverUrl || prev.ntfyServerUrl,
    ntfyTopic: payload.mobilePush.topic || prev.ntfyTopic,
    ntfyPrivacyMode: payload.mobilePush.privacyMode,
    learningByMode: {
      demo: mergeSyncIntoLearning(prev.learningByMode.demo, payload),
      google: mergeSyncIntoLearning(prev.learningByMode.google, payload)
    }
  };
}
