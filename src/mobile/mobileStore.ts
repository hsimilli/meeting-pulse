import { CalendarOption, LearningState, MeetingUserAction } from '../shared/types';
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
  adaptiveEscalation: boolean;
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
    adaptiveEscalation: true
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MobilePersistedState>;
    return {
      ...fallback,
      ...parsed,
      webClientId: parsed.webClientId?.trim() || DEFAULT_GOOGLE_WEB_CLIENT_ID,
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      learningByMode: {
        demo: parsed.learningByMode?.demo ?? fallback.learningByMode.demo,
        google: parsed.learningByMode?.google ?? fallback.learningByMode.google
      },
      eventActions: parsed.eventActions ?? {}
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
