import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDocs,
  getFirestore,
  onSnapshot,
  setDoc
} from 'firebase/firestore';
import {
  getMessaging,
  getToken,
  isSupported as isMessagingSupported,
  onMessage
} from 'firebase/messaging';
import { FIREBASE_CONFIG, FIREBASE_VAPID_KEY, isFirebaseConfigured } from '../shared/firebaseConfig';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import { CloudEventAction, CloudUpcomingMeeting } from './cloudMeetings';

export interface CloudUserProfile {
  email?: string;
  pushEnabled?: boolean;
  pushPrivacyMode?: boolean;
  pausedUntil?: number | null;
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

function getOrCreateMobileDeviceId(): string {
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

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  const fb = ensureFirebase();
  if (!fb) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(fb.auth, cb);
}

function isIosStandalonePwa(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone);
  return isIos && standalone;
}

export async function consumeFirebaseRedirectResult(): Promise<User | null> {
  const fb = ensureFirebase();
  if (!fb) return null;
  const cred = await getRedirectResult(fb.auth);
  return cred?.user ?? null;
}

export async function signInFirebaseWithGoogle(): Promise<User | null> {
  const fb = ensureFirebase();
  if (!fb) throw new Error('Sign-in configuration is missing.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  if (isIosStandalonePwa()) {
    await signInWithRedirect(fb.auth, provider);
    return null;
  }

  try {
    const cred = await signInWithPopup(fb.auth, provider);
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported'
    ) {
      await signInWithRedirect(fb.auth, provider);
      return null;
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  const fb = ensureFirebase();
  if (!fb) return;
  await signOut(fb.auth);
}

export async function deleteCloudAccountData(
  uid: string
): Promise<{ ok: boolean; error?: string }> {
  const fb = ensureFirebase();
  if (!fb || !uid) return { ok: false, error: 'Sign in first.' };
  try {
    const subcollections = ['devices', 'eventActions', 'upcomingMeetings', 'pushRequests'];
    for (const sub of subcollections) {
      const snap = await getDocs(collection(fb.db, 'users', uid, sub));
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => undefined)));
    }
    await deleteDoc(doc(fb.db, 'users', uid)).catch(() => undefined);
    await signOut(fb.auth);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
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
      onDoc(snap.exists() ? (snap.data() as CloudUserProfile) : null);
    },
    () => {}
  );
}

export function subscribeCloudUpcomingMeetings(
  uid: string,
  onMeetings: (meetings: CloudUpcomingMeeting[]) => void
): () => void {
  const fb = ensureFirebase();
  if (!fb || !uid) return () => {};
  return onSnapshot(
    collection(fb.db, 'users', uid, 'upcomingMeetings'),
    (snap) => {
      const next: CloudUpcomingMeeting[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        const eventId = typeof d.eventId === 'string' ? d.eventId : '';
        const startMs = typeof d.startMs === 'number' ? d.startMs : NaN;
        const endMs = typeof d.endMs === 'number' ? d.endMs : NaN;
        if (!eventId || !Number.isFinite(startMs) || !Number.isFinite(endMs)) return;
        const importanceTier =
          d.importanceTier === 'vip' ||
          d.importanceTier === 'high' ||
          d.importanceTier === 'normal' ||
          d.importanceTier === 'low'
            ? d.importanceTier
            : 'normal';
        const missRiskLevel =
          d.missRiskLevel === 'high' ||
          d.missRiskLevel === 'medium' ||
          d.missRiskLevel === 'low'
            ? d.missRiskLevel
            : 'low';
        next.push({
          eventId,
          title: typeof d.title === 'string' ? d.title : 'Untitled meeting',
          startMs,
          endMs,
          meetingUrl: typeof d.meetingUrl === 'string' ? d.meetingUrl : null,
          calendarName: typeof d.calendarName === 'string' ? d.calendarName : null,
          importanceScore:
            typeof d.importanceScore === 'number' ? d.importanceScore : 50,
          importanceTier,
          missRiskLevel,
          muted: Boolean(d.muted)
        });
      });
      onMeetings(next);
    },
    () => {}
  );
}

export function subscribeCloudEventActions(
  uid: string,
  onActions: (actions: Record<string, CloudEventAction>) => void
): () => void {
  const fb = ensureFirebase();
  if (!fb || !uid) return () => {};
  return onSnapshot(
    collection(fb.db, 'users', uid, 'eventActions'),
    (snap) => {
      const next: Record<string, CloudEventAction> = {};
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
    () => {}
  );
}

export async function writeCloudUserDoc(
  uid: string,
  profile: CloudUserProfile
): Promise<void> {
  const fb = ensureFirebase();
  if (!fb || !uid) return;
  const payload: Record<string, unknown> = {
    updatedAt: typeof profile.updatedAt === 'number' ? profile.updatedAt : Date.now()
  };
  if (typeof profile.email === 'string') payload.email = profile.email.slice(0, 200);
  if (typeof profile.pushEnabled === 'boolean') payload.pushEnabled = profile.pushEnabled;
  if (typeof profile.pushPrivacyMode === 'boolean') {
    payload.pushPrivacyMode = profile.pushPrivacyMode;
  }
  if (profile.pausedUntil !== undefined) {
    payload.pausedUntil = profile.pausedUntil === null ? null : Number(profile.pausedUntil);
  }
  await setDoc(doc(fb.db, 'users', uid), payload, { merge: true });
}

export async function writeCloudEventAction(
  uid: string,
  eventId: string,
  state: CloudEventAction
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
  if (!fb || !uid) return { ok: false, error: 'Sign in first.' };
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
  if (!fb || !uid) return { ok: false, registered: false, error: 'Sign in first.' };
  if (!EFFECTIVE_VAPID_KEY.trim()) {
    return {
      ok: false,
      registered: false,
      needsVapidKey: true,
      error: "Push notifications aren't configured yet."
    };
  }
  const supported = await isMessagingSupported().catch(() => false);
  if (!supported) {
    return {
      ok: false,
      registered: false,
      error: 'Push notifications are not supported in this browser mode. On iPhone, add this page to your Home Screen first.'
    };
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return {
      ok: false,
      registered: false,
      error: 'Allow browser notifications first.'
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
      return {
        ok: false,
        registered: false,
        error: "Couldn't activate notifications in this browser. Try reopening the app."
      };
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
          : 'MeetingPulse Mobile',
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
