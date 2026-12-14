import { CalendarOption, LearningState, MeetingUserAction } from '../shared/types';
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
  headsUpMinutes: number;
  adaptiveEscalation: boolean;
}

export function loadMobileState(): MobilePersistedState {
  const fallback: MobilePersistedState = {
    mode: 'demo',
    webClientId: '',
    userEmail: 'alex.morgan@acme-workspace.com',
    accounts: [],
    learningByMode: {
      demo: createDefaultLearningState(true),
      google: createDefaultLearningState(false)
    },
    eventActions: {},
    soundEnabled: true,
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

export function applyMobileAction(
  prev: Record<string, EventActionState>,
  eventId: string,
  action: MeetingUserAction
): Record<string, EventActionState> {
  const existing = prev[eventId] ?? { snoozeCount: 0 };
  return {
    ...prev,
    [eventId]: {
      ...existing,
      action,
      snoozedUntil: undefined
    }
  };
}
