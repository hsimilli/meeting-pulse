import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getFirestore,
  onSnapshot,
  setDoc,
  addDoc
} from 'firebase/firestore';
import {
  getMessaging,
  getToken,
  isSupported as isMessagingSupported,
  onMessage
} from 'firebase/messaging';
import { FIREBASE_CONFIG, FIREBASE_VAPID_KEY, isFirebaseConfigured } from '../shared/firebaseConfig';
import { EnrichedMeeting, MobilePushMode } from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import { EventActionState } from './mobileDefaults';

export interface CloudUserProfile {
  email?: string;
  headsUpMinutes?: number;
  takeoverMinutes?: number;
  adaptiveEscalation?: boolean;
  pushEnabled?: boolean;
  pushMode?: MobilePushMode;
  pushSendBriefings?: boolean;
  pushAwayThresholdSeconds?: number;
  pushPrivacyMode?: boolean;
  pausedUntil?: number | null;
  vipSeries?: Array<{ key: string; label: string }>;
  mutedSeries?: Array<{ key: string; label: string }>;
  vipAttendees?: Array<{ email: string; displayName?: string }>;
  updatedAt: number;
}

export interface FcmRegistrationResult {
  ok: boolean;
  registered: boolean;
  token?: string;
  needsVapidKey?: boolean;
  error?: string;
}

const EFFECTIVE_VAPID_KEY =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FIREBASE_VAPID_KEY || FIREBASE_VAPID_KEY;

const DEVICE_ID_STORAGE_KEY = 'meetingpulse_mobile_device_id_v1';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function ensureFirebase(): { app: FirebaseApp; auth: Auth; db: Firestore } | null {
  if (!isFirebaseConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
  }
  if (!cachedAuth) cachedAuth = getAuth(cachedApp);
  if (!cachedDb) cachedDb = getFirestore(cachedApp);
  return { app: cachedApp, auth: cachedAuth, db: cachedDb };
}

function safeDocId(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return encoded.slice(0, 120) || 'default';
}

export function getOrCreateMobileDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `mob-${crypto.randomUUID()}`
        : `mob-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `mob-ephemeral-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getFirebaseUser(): User | null {
  return ensureFirebase()?.auth.currentUser ?? null;
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  const fb = ensureFirebase();
  if (!fb) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(fb.auth, cb);
}

export async function signInFirebaseWithGoogle(): Promise<User> {
  const fb = ensureFirebase();
  if (!fb) {
    throw new Error('Firebase configuration is missing.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(fb.auth, provider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  const fb = ensureFirebase();
  if (!fb) return;
  await signOut(fb.auth);
}

export function subscribeCloudUserDoc(
  uid: string,
  onDoc: (profile: CloudUserProfile | null) => void
): () => void {
  const fb = ensureFirebase();
  if (!fb || !uid) return () => {};
  return onSnapshot(
    doc(fb.db, 'users', uid),
    (snap) => {
      if (!snap.exists()) {
        onDoc(null);
        return;
      }
      onDoc(snap.data() as CloudUserProfile);
    },
    () => {
      // Ignore transient listener errors when offline
    }
  );
}

export function subscribeCloudEventActions(
  uid: string,
  onActions: (actions: Record<string, EventActionState>) => void
): () => void {
  const fb = ensureFirebase();
  if (!fb || !uid) return () => {};
  return onSnapshot(
    collection(fb.db, 'users', uid, 'eventActions'),
    (snap) => {
      const next: Record<string, EventActionState> = {};
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        const eventId = typeof d.eventId === 'string' ? d.eventId : '';
        if (!eventId) return;
        next[eventId] = {
          action:
            d.action === 'joined' || d.action === 'already-in' || d.action === 'skipped'
              ? d.action
              : undefined,
          snoozedUntil: typeof d.snoozedUntil === 'number' ? d.snoozedUntil : undefined,
          snoozeCount: typeof d.snoozeCount === 'number' ? d.snoozeCount : 0,
          updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : Date.now()
        };
      });
      onActions(next);
    },
    () => {
      // Ignore transient offline listener errors
    }
  );
}

export async function writeCloudUserDoc(uid: string, profile: CloudUserProfile): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !uid) return;
  const payload: Record<string, unknown> = {
    updatedAt: typeof profile.updatedAt === 'number' ? profile.updatedAt : Date.now()
  };
  if (typeof profile.email === 'string') payload.email = profile.email.slice(0, 200);
  if (typeof profile.headsUpMinutes === 'number') {
    payload.headsUpMinutes = Math.min(30, Math.max(1, Math.round(profile.headsUpMinutes)));
  }
  if (typeof profile.takeoverMinutes === 'number') {
    payload.takeoverMinutes = Math.min(10, Math.max(0, Math.round(profile.takeoverMinutes)));
  }
  if (typeof profile.adaptiveEscalation === 'boolean') {
    payload.adaptiveEscalation = profile.adaptiveEscalation;
  }
  if (typeof profile.pushEnabled === 'boolean') {
    payload.pushEnabled = profile.pushEnabled;
  }
  if (profile.pushMode) payload.pushMode = profile.pushMode;
  if (typeof profile.pushSendBriefings === 'boolean') {
    payload.pushSendBriefings = profile.pushSendBriefings;
  }
  if (typeof profile.pushAwayThresholdSeconds === 'number') {
    payload.pushAwayThresholdSeconds = Math.min(
      600,
      Math.max(10, Math.round(profile.pushAwayThresholdSeconds))
    );
  }
  if (typeof profile.pushPrivacyMode === 'boolean') {
    payload.pushPrivacyMode = profile.pushPrivacyMode;
  }
  if (profile.pausedUntil !== undefined) {
    payload.pausedUntil = profile.pausedUntil === null ? null : Number(profile.pausedUntil);
  }
  if (Array.isArray(profile.vipSeries)) payload.vipSeries = profile.vipSeries.slice(0, 60);
  if (Array.isArray(profile.mutedSeries)) payload.mutedSeries = profile.mutedSeries.slice(0, 60);
  if (Array.isArray(profile.vipAttendees)) payload.vipAttendees = profile.vipAttendees.slice(0, 60);

  await setDoc(doc(fb.db, 'users', uid), payload, { merge: true });
}

export async function writeCloudEventAction(
  uid: string,
  eventId: string,
  state: EventActionState
): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !uid || !eventId) return;
  const trimmedId = eventId.slice(0, 300);
  await setDoc(doc(fb.db, 'users', uid, 'eventActions', safeDocId(trimmedId)), {
    eventId: trimmedId,
    action: state.action ?? null,
    snoozedUntil: typeof state.snoozedUntil === 'number' ? state.snoozedUntil : null,
    snoozeCount: Math.min(100, Math.max(0, Math.round(state.snoozeCount || 0))),
    updatedAt: typeof state.updatedAt === 'number' ? state.updatedAt : Date.now()
  });
}

export async function deleteCloudEventAction(uid: string, eventId: string): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !uid || !eventId) return;
  await deleteDoc(doc(fb.db, 'users', uid, 'eventActions', safeDocId(eventId.slice(0, 300))));
}

export async function syncCloudUpcomingMeetings(
  uid: string,
  meetings: EnrichedMeeting[]
): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !uid) return;
  const now = Date.now();
  const candidates = meetings
    .filter((m) => !m.isAllDay && m.userResponseStatus !== 'declined')
    .filter((m) => {
      const startMs = Date.parse(m.startIso);
      const endMs = Date.parse(m.endIso);
      return Number.isFinite(startMs) && endMs > now - 15 * 60_000 && startMs <= now + 12 * 3600_000;
    })
    .slice(0, 20);

  await Promise.all(
    candidates.map((m) => {
      const startMs = Date.parse(m.startIso);
      const endMs = Date.parse(m.endIso);
      const safeUrl = sanitizeExternalUrl(m.meetingLink?.url || m.htmlLink);
      return setDoc(
        doc(fb.db, 'users', uid, 'upcomingMeetings', safeDocId(m.id)),
        {
          eventId: m.id.slice(0, 300),
          title: (m.title || 'Untitled meeting').slice(0, 240),
          startMs,
          endMs,
          meetingUrl: safeUrl ? safeUrl.slice(0, 2048) : null,
          calendarName: m.calendarName ? m.calendarName.slice(0, 120) : null,
          importanceScore: Math.min(100, Math.max(0, Math.round(m.importance.score))),
          importanceTier: m.importance.tier,
          missRiskLevel: m.missRisk.level,
          effectiveHeadsUpMin: Math.min(
            60,
            Math.max(0, Math.round(m.missRisk.effectiveHeadsUpMin))
          ),
          effectiveTakeoverMin: Math.min(
            60,
            Math.max(0, Math.round(m.missRisk.effectiveTakeoverMin))
          ),
          muted: m.importance.pinned === 'muted',
          updatedAt: now
        },
        { merge: true }
      );
    })
  );
}

export async function createCloudPushRequest(
  uid: string,
  params: {
    kind: 'test' | 'alert' | 'briefing';
    title: string;
    body: string;
    url?: string;
    stage: 'heads-up' | 'takeover' | 'briefing' | 'test';
    privacyMode: boolean;
  }
): Promise<{ ok: boolean; error?: string }> {
  const fb = ensureFirebase();
  if (!fb || !uid) {
    return { ok: false, error: 'Sign in with Cloud Sync first.' };
  }
  const safeUrl = sanitizeExternalUrl(params.url);
  try {
    await addDoc(collection(fb.db, 'users', uid, 'pushRequests'), {
      status: 'pending',
      kind: params.kind,
      title: (params.title || 'MeetingPulse').slice(0, 160),
      body: (params.body || '').slice(0, 600),
      url: safeUrl ? safeUrl.slice(0, 2048) : null,
      stage: params.stage,
      privacyMode: Boolean(params.privacyMode),
      createdAt: Date.now()
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function registerDeviceFcmToken(uid: string): Promise<FcmRegistrationResult> {
  const fb = ensureFirebase();
  if (!fb || !uid) {
    return { ok: false, registered: false, error: 'Sign in with Cloud Sync first.' };
  }
  if (!EFFECTIVE_VAPID_KEY.trim()) {
    return {
      ok: false,
      registered: false,
      needsVapidKey: true,
      error: 'Web Push VAPID key is not configured yet (VITE_FIREBASE_VAPID_KEY).'
    };
  }
  const supported = await isMessagingSupported().catch(() => false);
  if (!supported) {
    return {
      ok: false,
      registered: false,
      error: 'Web Push (FCM) is not supported on this browser/mode.'
    };
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return {
      ok: false,
      registered: false,
      error: 'Grant browser Notifications permission first.'
    };
  }

  try {
    const swReg = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready : undefined;
    const messaging = getMessaging(fb.app);
    const token = await getToken(messaging, {
      vapidKey: EFFECTIVE_VAPID_KEY.trim(),
      serviceWorkerRegistration: swReg
    });
    if (!token || token.length < 20) {
      return { ok: false, registered: false, error: 'Browser did not return a valid FCM token.' };
    }

    const deviceId = getOrCreateMobileDeviceId();
    const isIosDevice =
      typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
    await setDoc(doc(fb.db, 'users', uid, 'devices', deviceId), {
      fcmToken: token.slice(0, 512),
      platform: isIosDevice ? 'ios-pwa' : 'web-pwa',
      label:
        typeof navigator !== 'undefined'
          ? navigator.userAgent.slice(0, 95)
          : 'MeetingPulse Mobile PWA',
      updatedAt: Date.now()
    });
    return { ok: true, registered: true, token };
  } catch (err) {
    return {
      ok: false,
      registered: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export function subscribeForegroundFcm(
  onPayload: (payload: { title: string; body: string; url?: string; urgent?: boolean }) => void
): () => void {
  const fb = ensureFirebase();
  if (!fb) return () => {};
  let unsub: () => void = () => {};
  let active = true;
  void isMessagingSupported()
    .then((supported) => {
      if (!active || !supported) return;
      const messaging = getMessaging(fb.app);
      unsub = onMessage(messaging, (msg) => {
        const data = msg.data || {};
        const title = data.title || msg.notification?.title || 'MeetingPulse';
        const body = data.body || msg.notification?.body || 'Upcoming meeting';
        const url = data.url;
        const urgent = data.urgent === '1' || data.urgent === 'true';
        onPayload({ title, body, url, urgent });
      });
    })
    .catch(() => {});
  return () => {
    active = false;
    unsub();
  };
}
