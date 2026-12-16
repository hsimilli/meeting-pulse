export type MeetingProvider = 'google-meet' | 'zoom' | 'teams' | 'webex' | 'other';

export interface MeetingLink {
  url: string;
  provider: MeetingProvider;
}

export type AttendeeResponseStatus = 'accepted' | 'declined' | 'tentative' | 'needsAction';

export interface Attendee {
  email: string;
  displayName?: string;
  responseStatus?: AttendeeResponseStatus;
  self?: boolean;
  organizer?: boolean;
  resource?: boolean;
}

export interface CalendarEvent {
  id: string;
  recurringEventId?: string;
  iCalUID?: string;
  calendarId: string;
  calendarName?: string;
  calendarColor?: string;
  accountEmail?: string;
  title: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
  isAllDay: boolean;
  transparency?: 'opaque' | 'transparent';
  organizerEmail?: string;
  organizerName?: string;
  userResponseStatus?: AttendeeResponseStatus;
  attendees: Attendee[];
  meetingLink?: MeetingLink;
  htmlLink?: string;
}

export type ActivityCategory = 'deep-focus' | 'active-call' | 'browser' | 'idle' | 'other';

export interface ActivityContext {
  idleSeconds: number;
  processName: string;
  windowTitle: string;
  category: ActivityCategory;
  updatedAt: number;
}

export type ImportanceTier = 'vip' | 'high' | 'normal' | 'low';

export interface ImportanceResult {
  score: number;
  tier: ImportanceTier;
  reasons: string[];
  pinned?: 'vip' | 'muted' | null;
}

export type RiskLevel = 'high' | 'medium' | 'low';

export interface MissRiskResult {
  score: number;
  level: RiskLevel;
  reasons: string[];
  effectiveHeadsUpMin: number;
  effectiveTakeoverMin: number;
}

export type MeetingUserAction = 'joined' | 'already-in' | 'skipped';

export interface EnrichedMeeting extends CalendarEvent {
  importance: ImportanceResult;
  missRisk: MissRiskResult;
  seriesKey: string;
  status: 'upcoming' | 'live' | 'ended';
  userAction?: MeetingUserAction;
  snoozedUntil?: number;
  snoozeCount: number;
}

export type TimeSlotBucket =
  | 'early-morning'
  | 'late-morning'
  | 'early-afternoon'
  | 'late-afternoon';

export interface TimeSlotStats {
  totalEvents: number;
  lateCount: number;
  missedCount: number;
  emaLateSeconds: number;
}

export interface SeriesLearningStats {
  key: string;
  label: string;
  joinedCount: number;
  skippedCount: number;
  lateCount: number;
  emaLateSeconds: number;
  pin?: 'vip' | 'muted' | null;
  lastUpdated: number;
}

export interface AttendeeLearningStats {
  email: string;
  displayName?: string;
  joinedCount: number;
  skippedCount: number;
  pin?: 'vip' | 'muted' | null;
}

export interface JoinHistoryEntry {
  id: string;
  eventId: string;
  seriesKey: string;
  title: string;
  scheduledStartIso: string;
  action: MeetingUserAction | 'missed';
  actionAtIso: string;
  offsetSeconds: number;
  importanceScore: number;
  missRiskScore: number;
}

export interface LearningState {
  timeSlots: Record<string, TimeSlotStats>;
  series: Record<string, SeriesLearningStats>;
  attendees: Record<string, AttendeeLearningStats>;
  history: JoinHistoryEntry[];
}

export type MobilePushMode = 'always' | 'away-or-high-risk' | 'takeover-only';

export interface MobilePushSettings {
  enabled: boolean;
  mode: MobilePushMode;
  sendBriefings: boolean;
  awayThresholdSeconds: number;
  privacyMode: boolean;
}

export interface CloudSyncStatus {
  configured: boolean;
  signedIn: boolean;
  email: string | null;
  uid: string | null;
  registeredDevices: number;
  lastSyncedAt: number | null;
  error: string | null;
}

export interface MobileSyncPayload {
  v: 1;
  headsUpMinutes: number;
  takeoverMinutes: number;
  mobilePush: MobilePushSettings;
  vipSeries: Array<{ key: string; label: string }>;
  mutedSeries: Array<{ key: string; label: string }>;
  vipAttendees: Array<{ email: string; displayName?: string }>;
}

export interface AppSettings {
  mode: 'demo' | 'google';
  googleClientId: string;
  googleClientSecret: string;
  selectedCalendarIds: string[];
  userEmail: string;
  headsUpMinutes: number;
  takeoverMinutes: number;
  adaptiveEscalation: boolean;
  showMiniBar: boolean;
  miniBarWindowMinutes: number;
  soundEnabled: boolean;
  activitySensingEnabled: boolean;
  autoLaunch: boolean;
  morningBriefingTime: string;
  morningBriefingEnabled: boolean;
  afternoonBriefingTime: string;
  afternoonBriefingEnabled: boolean;
  pausedUntil: number | null;
  onboardingDismissed: boolean;
  mobilePush: MobilePushSettings;
}

export interface AlertPayload {
  meeting: EnrichedMeeting;
  stage: 'heads-up' | 'takeover';
  triggeredAt: number;
  isTest?: boolean;
}

export interface BriefingPayload {
  period: 'morning' | 'afternoon';
  generatedAt: number;
  meetings: EnrichedMeeting[];
  stats: {
    total: number;
    highImportance: number;
    highRisk: number;
    nextFreeWindowLabel: string;
  };
}

export interface CalendarOption {
  id: string;
  summary: string;
  primary?: boolean;
  backgroundColor?: string;
  accountEmail?: string;
}

export interface ConnectedGoogleAccount {
  email: string;
  selectedCalendarIds: string[];
  calendars: CalendarOption[];
  lastSyncedAt: number | null;
  error: string | null;
}

export interface SyncStatus {
  lastSyncedAt: number | null;
  syncing: boolean;
  error: string | null;
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error'
  | 'unsupported';

export interface UpdateState {
  currentVersion: string;
  status: UpdateStatus;
  availableVersion?: string;
  downloadPercent?: number;
  message?: string;
  checkedAt?: number;
  releasesUrl: string;
  isStoreManaged?: boolean;
}

export interface AppSnapshot {
  now: number;
  settings: AppSettings;
  meetings: EnrichedMeeting[];
  learning: LearningState;
  activity: ActivityContext;
  syncStatus: SyncStatus;
  availableCalendars: CalendarOption[];
  googleAccounts: ConnectedGoogleAccount[];
  googleConnected: boolean;
  hasBundledGoogleAuth: boolean;
  oauthCredentialSource: 'bundled' | 'custom' | 'none';
  activeAlert: AlertPayload | null;
  briefing: BriefingPayload | null;
  updateState: UpdateState;
  mobileAppUrl: string;
  cloudSync: CloudSyncStatus;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt: number;
  scope?: string;
}

export interface MeetingPulseAPI {
  getSnapshot: () => Promise<AppSnapshot>;
  onSnapshot: (cb: (snapshot: AppSnapshot) => void) => () => void;
  joinMeeting: (eventId: string) => Promise<void>;
  markAlreadyIn: (eventId: string) => Promise<void>;
  skipMeeting: (eventId: string) => Promise<void>;
  snoozeMeeting: (eventId: string, minutes: number) => Promise<void>;
  clearMeetingAction: (eventId: string) => Promise<void>;
  togglePin: (
    kind: 'series' | 'attendee',
    key: string,
    label: string,
    pin: 'vip' | 'muted' | null
  ) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  syncNow: () => Promise<void>;
  connectGoogle: (loginHint?: string) => Promise<{ ok: boolean; error?: string }>;
  cancelGoogleAuth: () => Promise<void>;
  disconnectGoogle: () => Promise<void>;
  removeGoogleAccount: (email: string) => Promise<void>;
  setAccountCalendars: (email: string, calendarIds: string[]) => Promise<void>;
  importGoogleCredentialsJson: () => Promise<{
    ok: boolean;
    clientId?: string;
    error?: string;
  }>;
  triggerTestAlert: (stage: 'heads-up' | 'takeover') => Promise<void>;
  showBriefing: (period?: 'morning' | 'afternoon') => Promise<void>;
  dismissBriefing: () => Promise<void>;
  openDashboard: (tab?: string) => Promise<void>;
  onNavigateTab: (cb: (tab: string) => void) => () => void;
  resetLearning: () => Promise<void>;
  pauseAlerts: (minutes: number | null) => Promise<void>;
  checkForUpdates: () => Promise<UpdateState>;
  installUpdate: () => Promise<void>;
  openReleasesPage: () => Promise<void>;
  sendTestMobilePush: () => Promise<{ ok: boolean; error?: string }>;
  syncCloudNow: () => Promise<void>;
  deleteCloudData: () => Promise<{ ok: boolean; error?: string }>;
  setCloudSyncAccount: (email: string) => Promise<{ ok: boolean; error?: string }>;
  openExternalUrl: (url: string) => Promise<void>;
  resetWindowPositions: () => Promise<void>;
  openWindowsStartupSettings: () => Promise<void>;
}

declare global {
  interface Window {
    meetingPulse: MeetingPulseAPI;
  }
}
