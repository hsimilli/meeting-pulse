import * as fs from 'fs';
import * as path from 'path';
import {
  AppSettings,
  CalendarOption,
  LearningState,
  MeetingUserAction,
  MobilePushSettings,
  OAuthTokens
} from '../shared/types';

export interface EventActionState {
  action?: MeetingUserAction;
  snoozedUntil?: number;
  snoozeCount: number;
  headsUpFired?: boolean;
  takeoverFired?: boolean;
  missedRecorded?: boolean;
  updatedAt?: number;
}

export interface PersistedGoogleAccount {
  email: string;
  selectedCalendarIds: string[];
  calendars: CalendarOption[];
  oauthTokensEncrypted?: string;
  oauthTokensPlain?: OAuthTokens;
  lastSyncedAt?: number | null;
}

export interface PersistedFirebaseSession {
  uid: string;
  email: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface PersistedState {
  version: number;
  settings: AppSettings;
  learningByMode: {
    demo: LearningState;
    google: LearningState;
  };
  googleAccounts: PersistedGoogleAccount[];
  oauthTokensEncrypted?: string;
  oauthTokensPlain?: OAuthTokens;
  firebaseAuthEncrypted?: string;
  firebaseAuthPlain?: PersistedFirebaseSession;
  lastBriefingDateKeys: {
    morning?: string;
    afternoon?: string;
  };
  eventActions: Record<string, EventActionState>;
  miniBarPosition?: { x: number; y: number } | null;
  headsUpPosition?: { x: number; y: number } | null;
}

export function createDefaultMobilePushSettings(): MobilePushSettings {
  return {
    enabled: false,
    mode: 'away-or-high-risk',
    sendBriefings: true,
    awayThresholdSeconds: 45,
    privacyMode: false
  };
}

export function createDefaultSettings(): AppSettings {
  return {
    mode: 'demo',
    googleClientId: '',
    googleClientSecret: '',
    selectedCalendarIds: ['primary'],
    userEmail: 'alex.morgan@acme-workspace.com',
    headsUpMinutes: 3,
    takeoverMinutes: 1,
    adaptiveEscalation: true,
    showMiniBar: true,
    miniBarWindowMinutes: 15,
    soundEnabled: true,
    activitySensingEnabled: true,
    autoLaunch: false,
    morningBriefingTime: '08:45',
    morningBriefingEnabled: true,
    afternoonBriefingTime: '13:15',
    afternoonBriefingEnabled: true,
    pausedUntil: null,
    onboardingDismissed: false,
    mobilePush: createDefaultMobilePushSettings()
  };
}

export function createDefaultLearningState(includeDemoSeed = false): LearningState {
  if (!includeDemoSeed) {
    return {
      timeSlots: {},
      series: {},
      attendees: {},
      history: []
    };
  }

  const now = Date.now();
  return {
    timeSlots: {
      'early-morning': { totalEvents: 5, lateCount: 1, missedCount: 0, emaLateSeconds: -12 },
      'late-morning': { totalEvents: 8, lateCount: 4, missedCount: 1, emaLateSeconds: 78 },
      'early-afternoon': { totalEvents: 6, lateCount: 3, missedCount: 0, emaLateSeconds: 54 },
      'late-afternoon': { totalEvents: 4, lateCount: 1, missedCount: 0, emaLateSeconds: 18 }
    },
    series: {
      'series:weekly-acme-client-sync': {
        key: 'series:weekly-acme-client-sync',
        label: 'Client Escalation & Launch Sync',
        joinedCount: 6,
        skippedCount: 0,
        lateCount: 3,
        emaLateSeconds: 65,
        pin: 'vip',
        lastUpdated: now - 86400_000
      },
      'series:all-hands-fyi': {
        key: 'series:all-hands-fyi',
        label: 'Company Townhall FYI (Optional)',
        joinedCount: 1,
        skippedCount: 4,
        lateCount: 0,
        emaLateSeconds: 0,
        pin: null,
        lastUpdated: now - 172800_000
      }
    },
    attendees: {
      'sarah.chen@client-partner.io': {
        email: 'sarah.chen@client-partner.io',
        displayName: 'Sarah Chen',
        joinedCount: 5,
        skippedCount: 0,
        pin: 'vip'
      }
    },
    history: [
      {
        id: 'seed-1',
        eventId: 'hist-1',
        seriesKey: 'series:weekly-acme-client-sync',
        title: 'Client Escalation & Launch Sync',
        scheduledStartIso: new Date(now - 86400_000).toISOString(),
        action: 'joined',
        actionAtIso: new Date(now - 86400_000 + 82_000).toISOString(),
        offsetSeconds: 82,
        importanceScore: 92,
        missRiskScore: 71
      },
      {
        id: 'seed-2',
        eventId: 'hist-2',
        seriesKey: 'series:eng-1on1-maya',
        title: '1:1 Alex <> Maya',
        scheduledStartIso: new Date(now - 172800_000).toISOString(),
        action: 'joined',
        actionAtIso: new Date(now - 172800_000 - 20_000).toISOString(),
        offsetSeconds: -20,
        importanceScore: 78,
        missRiskScore: 34
      },
      {
        id: 'seed-3',
        eventId: 'hist-3',
        seriesKey: 'series:all-hands-fyi',
        title: 'Company Townhall FYI (Optional)',
        scheduledStartIso: new Date(now - 259200_000).toISOString(),
        action: 'skipped',
        actionAtIso: new Date(now - 259200_000 - 120_000).toISOString(),
        offsetSeconds: -120,
        importanceScore: 22,
        missRiskScore: 20
      }
    ]
  };
}

export function createDefaultPersistedState(): PersistedState {
  return {
    version: 3,
    settings: createDefaultSettings(),
    learningByMode: {
      demo: createDefaultLearningState(true),
      google: createDefaultLearningState(false)
    },
    googleAccounts: [],
    lastBriefingDateKeys: {},
    eventActions: {}
  };
}

function sanitizeLearningState(raw: unknown, fallback: LearningState): LearningState {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Partial<LearningState>;
  return {
    timeSlots: obj.timeSlots ?? fallback.timeSlots,
    series: obj.series ?? fallback.series,
    attendees: obj.attendees ?? fallback.attendees,
    history: Array.isArray(obj.history) ? obj.history : fallback.history
  };
}

export function mergePersistedState(raw: unknown): PersistedState {
  const base = createDefaultPersistedState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<PersistedState> & { learning?: LearningState };

  const rawPush = (obj.settings?.mobilePush ?? {}) as Partial<MobilePushSettings>;
  const settings: AppSettings = {
    ...base.settings,
    ...(obj.settings ?? {}),
    mobilePush: {
      enabled:
        typeof rawPush.enabled === 'boolean' ? rawPush.enabled : base.settings.mobilePush.enabled,
      mode: rawPush.mode ?? base.settings.mobilePush.mode,
      sendBriefings:
        typeof rawPush.sendBriefings === 'boolean'
          ? rawPush.sendBriefings
          : base.settings.mobilePush.sendBriefings,
      awayThresholdSeconds:
        typeof rawPush.awayThresholdSeconds === 'number'
          ? rawPush.awayThresholdSeconds
          : base.settings.mobilePush.awayThresholdSeconds,
      privacyMode:
        typeof rawPush.privacyMode === 'boolean'
          ? rawPush.privacyMode
          : base.settings.mobilePush.privacyMode
    }
  };

  let demoLearning = base.learningByMode.demo;
  let googleLearning = base.learningByMode.google;

  if (obj.learningByMode) {
    demoLearning = sanitizeLearningState(obj.learningByMode.demo, base.learningByMode.demo);
    googleLearning = sanitizeLearningState(obj.learningByMode.google, base.learningByMode.google);
  } else if (obj.learning) {
    if (settings.mode === 'google') {
      googleLearning = sanitizeLearningState(obj.learning, base.learningByMode.google);
    } else {
      demoLearning = sanitizeLearningState(obj.learning, base.learningByMode.demo);
    }
  }

  let googleAccounts: PersistedGoogleAccount[] = Array.isArray(obj.googleAccounts)
    ? obj.googleAccounts
        .filter((a): a is PersistedGoogleAccount => Boolean(a && typeof a.email === 'string'))
        .map((a) => ({
          email: a.email.toLowerCase(),
          selectedCalendarIds: Array.isArray(a.selectedCalendarIds)
            ? a.selectedCalendarIds
            : ['primary'],
          calendars: Array.isArray(a.calendars) ? a.calendars : [],
          oauthTokensEncrypted: a.oauthTokensEncrypted,
          oauthTokensPlain: a.oauthTokensPlain,
          lastSyncedAt: a.lastSyncedAt ?? null
        }))
    : [];

  // Migrate legacy v1/v2 single-account tokens if present
  if (
    googleAccounts.length === 0 &&
    (obj.oauthTokensEncrypted || obj.oauthTokensPlain)
  ) {
    googleAccounts = [
      {
        email: (settings.userEmail || 'primary@google-account').toLowerCase(),
        selectedCalendarIds:
          Array.isArray(settings.selectedCalendarIds) && settings.selectedCalendarIds.length > 0
            ? settings.selectedCalendarIds
            : ['primary'],
        calendars: [],
        oauthTokensEncrypted: obj.oauthTokensEncrypted,
        oauthTokensPlain: obj.oauthTokensPlain,
        lastSyncedAt: null
      }
    ];
  }

  return {
    version: 3,
    settings,
    learningByMode: {
      demo: demoLearning,
      google: googleLearning
    },
    googleAccounts,
    firebaseAuthEncrypted: obj.firebaseAuthEncrypted,
    firebaseAuthPlain: obj.firebaseAuthPlain,
    lastBriefingDateKeys: obj.lastBriefingDateKeys ?? {},
    eventActions: obj.eventActions ?? {},
    miniBarPosition:
      obj.miniBarPosition &&
      typeof obj.miniBarPosition.x === 'number' &&
      typeof obj.miniBarPosition.y === 'number' &&
      Number.isFinite(obj.miniBarPosition.x) &&
      Number.isFinite(obj.miniBarPosition.y)
        ? { x: Math.round(obj.miniBarPosition.x), y: Math.round(obj.miniBarPosition.y) }
        : null,
    headsUpPosition:
      obj.headsUpPosition &&
      typeof obj.headsUpPosition.x === 'number' &&
      typeof obj.headsUpPosition.y === 'number' &&
      Number.isFinite(obj.headsUpPosition.x) &&
      Number.isFinite(obj.headsUpPosition.y)
        ? { x: Math.round(obj.headsUpPosition.x), y: Math.round(obj.headsUpPosition.y) }
        : null
  };
}

export interface SafeCryptoAdapter {
  isAvailable: () => boolean;
  encrypt: (plain: string) => string;
  decrypt: (cipher: string) => string;
}

export interface StateStoreOptions {
  allowPlaintextTokenFallback?: boolean;
}

export class StateStore {
  private readonly filePath: string;
  private readonly crypto?: SafeCryptoAdapter;
  private readonly allowPlaintextTokenFallback: boolean;
  private state: PersistedState;

  constructor(
    userDataDir: string,
    crypto?: SafeCryptoAdapter,
    options: StateStoreOptions = {}
  ) {
    this.filePath = path.join(userDataDir, 'meeting-pulse-state.json');
    this.crypto = crypto;
    this.allowPlaintextTokenFallback = Boolean(options.allowPlaintextTokenFallback);
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createDefaultPersistedState();
      }
      const text = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(text);
      return mergePersistedState(parsed);
    } catch {
      return createDefaultPersistedState();
    }
  }

  getState(): PersistedState {
    return this.state;
  }

  save(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const next: AppSettings = {
      ...this.state.settings,
      ...partial
    };
    if (next.headsUpMinutes > 0 && next.takeoverMinutes >= next.headsUpMinutes) {
      next.takeoverMinutes = Math.max(0, next.headsUpMinutes - 1);
    }
    this.state.settings = next;
    this.save();
    return this.state.settings;
  }

  getLearning(mode: 'demo' | 'google' = this.state.settings.mode): LearningState {
    return this.state.learningByMode[mode];
  }

  setLearning(learning: LearningState, mode: 'demo' | 'google' = this.state.settings.mode): void {
    this.state.learningByMode[mode] = learning;
    this.save();
  }

  resetLearning(mode: 'demo' | 'google' = this.state.settings.mode): LearningState {
    const fresh = createDefaultLearningState(mode === 'demo');
    this.state.learningByMode[mode] = fresh;
    this.save();
    return fresh;
  }

  getEventAction(eventId: string): EventActionState {
    return this.state.eventActions[eventId] ?? { snoozeCount: 0 };
  }

  setEventAction(eventId: string, updater: (prev: EventActionState) => EventActionState): void {
    const prev = this.getEventAction(eventId);
    const next = updater(prev);
    this.state.eventActions[eventId] = {
      ...next,
      updatedAt: next.updatedAt ?? Date.now()
    };
    this.pruneOldEventActions();
    this.save();
  }

  clearEventAction(eventId: string): void {
    if (this.state.eventActions[eventId]) {
      delete this.state.eventActions[eventId];
      this.save();
    }
  }

  private pruneOldEventActions(): void {
    const entries = Object.entries(this.state.eventActions);
    if (entries.length <= 250) return;
    entries.sort((a, b) => (a[1].updatedAt ?? 0) - (b[1].updatedAt ?? 0));
    const excessCount = entries.length - 200;
    for (let i = 0; i < excessCount; i += 1) {
      delete this.state.eventActions[entries[i][0]];
    }
  }

  private encodeSecret<T>(payload: T, refusalMessage: string): {
    encrypted?: string;
    plain?: T;
  } {
    const serialized = JSON.stringify(payload);
    if (this.crypto && this.crypto.isAvailable()) {
      return { encrypted: this.crypto.encrypt(serialized) };
    }
    if (!this.allowPlaintextTokenFallback) {
      throw new Error(refusalMessage);
    }
    return { plain: payload };
  }

  private decodeSecret<T>(encrypted?: string, plain?: T): T | null {
    if (encrypted && this.crypto && this.crypto.isAvailable()) {
      try {
        return JSON.parse(this.crypto.decrypt(encrypted)) as T;
      } catch {
        return null;
      }
    }
    return plain ?? null;
  }

  private encodeTokens(tokens: OAuthTokens): {
    oauthTokensEncrypted?: string;
    oauthTokensPlain?: OAuthTokens;
  } {
    const res = this.encodeSecret(
      tokens,
      'Secure OS token encryption is unavailable; refusing to persist unencrypted Google OAuth tokens.'
    );
    return {
      oauthTokensEncrypted: res.encrypted,
      oauthTokensPlain: res.plain
    };
  }

  private decodeTokens(acc: {
    oauthTokensEncrypted?: string;
    oauthTokensPlain?: OAuthTokens;
  }): OAuthTokens | null {
    return this.decodeSecret(acc.oauthTokensEncrypted, acc.oauthTokensPlain);
  }

  getFirebaseSession(): PersistedFirebaseSession | null {
    return this.decodeSecret(
      this.state.firebaseAuthEncrypted,
      this.state.firebaseAuthPlain
    );
  }

  setFirebaseSession(session: PersistedFirebaseSession): void {
    const res = this.encodeSecret(
      session,
      'Secure OS token encryption is unavailable; refusing to persist unencrypted Firebase auth tokens.'
    );
    this.state.firebaseAuthEncrypted = res.encrypted;
    this.state.firebaseAuthPlain = res.plain;
    this.save();
  }

  clearFirebaseSession(): void {
    delete this.state.firebaseAuthEncrypted;
    delete this.state.firebaseAuthPlain;
    this.save();
  }

  getGoogleAccounts(): PersistedGoogleAccount[] {
    return this.state.googleAccounts;
  }

  upsertGoogleAccount(
    email: string,
    tokens: OAuthTokens,
    calendars?: CalendarOption[],
    selectedCalendarIds?: string[]
  ): PersistedGoogleAccount {
    const normalizedEmail = email.trim().toLowerCase();
    const existingIdx = this.state.googleAccounts.findIndex(
      (a) => a.email.toLowerCase() === normalizedEmail
    );
    const encoded = this.encodeTokens(tokens);

    if (existingIdx >= 0) {
      const existing = this.state.googleAccounts[existingIdx];
      const updated: PersistedGoogleAccount = {
        ...existing,
        email: normalizedEmail,
        calendars: calendars ?? existing.calendars,
        selectedCalendarIds: selectedCalendarIds ?? existing.selectedCalendarIds,
        oauthTokensEncrypted: encoded.oauthTokensEncrypted,
        oauthTokensPlain: encoded.oauthTokensPlain
      };
      this.state.googleAccounts[existingIdx] = updated;
      this.save();
      return updated;
    }

    const created: PersistedGoogleAccount = {
      email: normalizedEmail,
      selectedCalendarIds: selectedCalendarIds ?? ['primary'],
      calendars: calendars ?? [],
      oauthTokensEncrypted: encoded.oauthTokensEncrypted,
      oauthTokensPlain: encoded.oauthTokensPlain,
      lastSyncedAt: null
    };
    this.state.googleAccounts.push(created);
    this.save();
    return created;
  }

  getAccountTokens(email: string): OAuthTokens | null {
    const normalized = email.trim().toLowerCase();
    const acc = this.state.googleAccounts.find((a) => a.email.toLowerCase() === normalized);
    if (!acc) return null;
    return this.decodeTokens(acc);
  }

  setAccountTokens(email: string, tokens: OAuthTokens): void {
    const normalized = email.trim().toLowerCase();
    const acc = this.state.googleAccounts.find((a) => a.email.toLowerCase() === normalized);
    if (!acc) return;
    const encoded = this.encodeTokens(tokens);
    acc.oauthTokensEncrypted = encoded.oauthTokensEncrypted;
    acc.oauthTokensPlain = encoded.oauthTokensPlain;
    this.save();
  }

  updateAccountCalendars(
    email: string,
    calendars: CalendarOption[],
    defaultToPrimaryIfPlaceholder = false
  ): void {
    const normalized = email.trim().toLowerCase();
    const acc = this.state.googleAccounts.find((a) => a.email.toLowerCase() === normalized);
    if (!acc) return;
    acc.calendars = calendars;
    if (
      defaultToPrimaryIfPlaceholder &&
      calendars.length > 0 &&
      acc.selectedCalendarIds.length === 1 &&
      acc.selectedCalendarIds[0] === 'primary'
    ) {
      const primaryCal = calendars.find((c) => c.primary);
      if (primaryCal) {
        acc.selectedCalendarIds = [primaryCal.id];
      }
    }
    acc.lastSyncedAt = Date.now();
    this.save();
  }

  setAccountSelectedCalendars(email: string, selectedCalendarIds: string[]): void {
    const normalized = email.trim().toLowerCase();
    const acc = this.state.googleAccounts.find((a) => a.email.toLowerCase() === normalized);
    if (!acc) return;
    acc.selectedCalendarIds = [...selectedCalendarIds];
    this.save();
  }

  removeGoogleAccount(email: string): void {
    const normalized = email.trim().toLowerCase();
    this.state.googleAccounts = this.state.googleAccounts.filter(
      (a) => a.email.toLowerCase() !== normalized
    );
    this.save();
  }

  clearAllGoogleAccounts(): void {
    this.state.googleAccounts = [];
    delete this.state.oauthTokensEncrypted;
    delete this.state.oauthTokensPlain;
    this.save();
  }

  markBriefingShown(period: 'morning' | 'afternoon', dateKey: string): void {
    this.state.lastBriefingDateKeys[period] = dateKey;
    this.save();
  }

  getMiniBarPosition(): { x: number; y: number } | null {
    const p = this.state.miniBarPosition;
    if (
      p &&
      typeof p.x === 'number' &&
      typeof p.y === 'number' &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y)
    ) {
      return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return null;
  }

  setMiniBarPosition(pos: { x: number; y: number } | null): void {
    if (
      pos &&
      typeof pos.x === 'number' &&
      typeof pos.y === 'number' &&
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.y)
    ) {
      this.state.miniBarPosition = { x: Math.round(pos.x), y: Math.round(pos.y) };
    } else {
      this.state.miniBarPosition = null;
    }
    this.save();
  }

  getHeadsUpPosition(): { x: number; y: number } | null {
    const p = this.state.headsUpPosition;
    if (
      p &&
      typeof p.x === 'number' &&
      typeof p.y === 'number' &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y)
    ) {
      return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    return null;
  }

  setHeadsUpPosition(pos: { x: number; y: number } | null): void {
    if (
      pos &&
      typeof pos.x === 'number' &&
      typeof pos.y === 'number' &&
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.y)
    ) {
      this.state.headsUpPosition = { x: Math.round(pos.x), y: Math.round(pos.y) };
    } else {
      this.state.headsUpPosition = null;
    }
    this.save();
  }
}
