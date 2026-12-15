import { FIREBASE_CONFIG, isFirebaseConfigured } from '../shared/firebaseConfig';
import {
  CloudSyncStatus,
  EnrichedMeeting,
  MeetingUserAction,
  OAuthTokens
} from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';
import { FirebasePushRequestPayload } from './mobilePush';
import { PersistedFirebaseSession, StateStore } from './store';

const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;

interface FsValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  stringValue?: string;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
}

function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function fromFsValue(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) {
    return (v.arrayValue?.values ?? []).map((item) => fromFsValue(item));
  }
  if ('mapValue' in v) {
    return fromFsFields(v.mapValue?.fields);
  }
  return undefined;
}

function fromFsFields(fields?: Record<string, FsValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

function safeDocId(raw: string): string {
  return Buffer.from(raw, 'utf8').toString('base64url').slice(0, 120);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const text = await resp.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    if (!resp.ok) {
      const errObj = parsed as { error?: { message?: string } };
      throw new Error(errObj?.error?.message || `HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    return parsed as T;
  } finally {
    clearTimeout(timer);
  }
}

export class FirebaseDesktopBridge {
  private status: CloudSyncStatus;
  private syncing = false;
  private lastSyncAt = 0;

  constructor(
    private readonly store: StateStore,
    private readonly onStatusChange: () => void
  ) {
    const existing = this.store.getFirebaseSession();
    this.status = {
      configured: isFirebaseConfigured(),
      signedIn: Boolean(existing?.uid),
      email: existing?.email ?? null,
      uid: existing?.uid ?? null,
      registeredDevices: 0,
      lastSyncedAt: null,
      error: null
    };
  }

  getStatus(): CloudSyncStatus {
    return this.status;
  }

  private updateStatus(patch: Partial<CloudSyncStatus>): void {
    this.status = { ...this.status, ...patch };
    this.onStatusChange();
  }

  async signInWithGoogleTokens(email: string, tokens: OAuthTokens): Promise<void> {
    if (!isFirebaseConfigured()) return;
    if (!tokens.idToken && !tokens.accessToken) return;

    const postBody = tokens.idToken
      ? `id_token=${encodeURIComponent(tokens.idToken)}&providerId=google.com`
      : `access_token=${encodeURIComponent(tokens.accessToken)}&providerId=google.com`;

    const resp = await fetchJsonWithTimeout<{
      localId?: string;
      email?: string;
      idToken?: string;
      refreshToken?: string;
      expiresIn?: string;
    }>(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestUri: 'http://localhost',
          postBody,
          returnSecureToken: true,
          returnIdpCredential: true
        })
      }
    );

    if (!resp.localId || !resp.idToken || !resp.refreshToken) {
      throw new Error('Firebase signInWithIdp response missing credentials.');
    }

    const session: PersistedFirebaseSession = {
      uid: resp.localId,
      email: (resp.email || email).toLowerCase(),
      idToken: resp.idToken,
      refreshToken: resp.refreshToken,
      expiresAt: Date.now() + Number(resp.expiresIn || '3600') * 1000
    };
    this.store.setFirebaseSession(session);
    this.updateStatus({
      signedIn: true,
      uid: session.uid,
      email: session.email,
      error: null
    });
  }

  signOut(): void {
    this.store.clearFirebaseSession();
    this.updateStatus({
      signedIn: false,
      uid: null,
      email: null,
      registeredDevices: 0,
      error: null
    });
  }

  private async ensureSession(): Promise<PersistedFirebaseSession | null> {
    if (!isFirebaseConfigured()) return null;

    let session = this.store.getFirebaseSession();
    if (!session) {
      // Bootstrap Firebase Auth silently using the first connected Google account if available
      const accounts = this.store.getGoogleAccounts();
      for (const acc of accounts) {
        const tok = this.store.getAccountTokens(acc.email);
        if (tok && (tok.idToken || tok.accessToken)) {
          try {
            await this.signInWithGoogleTokens(acc.email, tok);
            session = this.store.getFirebaseSession();
            if (session) break;
          } catch {
            // Try next account
          }
        }
      }
    }

    if (!session) return null;

    if (Date.now() < session.expiresAt - 120_000) {
      return session;
    }

    try {
      const refreshed = await fetchJsonWithTimeout<{
        id_token?: string;
        refresh_token?: string;
        expires_in?: string;
        user_id?: string;
      }>(
        `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: session.refreshToken
          }).toString()
        }
      );

      if (!refreshed.id_token) {
        throw new Error('Failed to refresh Firebase ID token.');
      }

      const updated: PersistedFirebaseSession = {
        uid: refreshed.user_id || session.uid,
        email: session.email,
        idToken: refreshed.id_token,
        refreshToken: refreshed.refresh_token || session.refreshToken,
        expiresAt: Date.now() + Number(refreshed.expires_in || '3600') * 1000
      };
      this.store.setFirebaseSession(updated);
      return updated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/TOKEN_EXPIRED|USER_DISABLED|INVALID_REFRESH_TOKEN/i.test(msg)) {
        this.signOut();
      }
      this.updateStatus({ error: msg });
      return null;
    }
  }

  private async listDocs(
    relCollectionPath: string,
    idToken: string
  ): Promise<Array<{ name: string; data: Record<string, unknown> }>> {
    const resp = await fetchJsonWithTimeout<{
      documents?: Array<{ name: string; fields?: Record<string, FsValue> }>;
    }>(`${FIRESTORE_BASE}/${relCollectionPath}?pageSize=100`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    return (resp.documents ?? []).map((d) => ({
      name: d.name,
      data: fromFsFields(d.fields)
    }));
  }

  private async patchDoc(
    relDocPath: string,
    payload: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    await fetchJsonWithTimeout(`${FIRESTORE_BASE}/${relDocPath}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields: toFsFields(payload) })
    });
  }

  private async createDoc(
    relCollectionPath: string,
    payload: Record<string, unknown>,
    idToken: string
  ): Promise<void> {
    await fetchJsonWithTimeout(`${FIRESTORE_BASE}/${relCollectionPath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields: toFsFields(payload) })
    });
  }

  private async deleteByName(fullDocName: string, idToken: string): Promise<void> {
    await fetchJsonWithTimeout(`https://firestore.googleapis.com/v1/${fullDocName}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` }
    });
  }

  async syncToCloud(meetings: EnrichedMeeting[], force = false): Promise<void> {
    if (!isFirebaseConfigured()) return;
    if (this.syncing) return;
    const now = Date.now();
    if (!force && now - this.lastSyncAt < 10_000) return;

    this.syncing = true;
    try {
      const session = await this.ensureSession();
      if (!session) {
        return;
      }

      const persisted = this.store.getState();
      const settings = persisted.settings;
      const learning = this.store.getLearning();
      const uid = session.uid;

      const vipSeries = Object.values(learning.series)
        .filter((s) => s.pin === 'vip')
        .slice(0, 50)
        .map((s) => ({ key: s.key, label: s.label.slice(0, 120) }));

      const mutedSeries = Object.values(learning.series)
        .filter((s) => s.pin === 'muted')
        .slice(0, 50)
        .map((s) => ({ key: s.key, label: s.label.slice(0, 120) }));

      const vipAttendees = Object.values(learning.attendees)
        .filter((a) => a.pin === 'vip')
        .slice(0, 50)
        .map((a) => ({
          email: a.email.toLowerCase(),
          ...(a.displayName ? { displayName: a.displayName.slice(0, 80) } : {})
        }));

      await this.patchDoc(
        `users/${uid}`,
        {
          email: session.email,
          headsUpMinutes: Math.min(30, Math.max(1, Math.round(settings.headsUpMinutes || 3))),
          takeoverMinutes: Math.min(10, Math.max(0, Math.round(settings.takeoverMinutes ?? 1))),
          adaptiveEscalation: Boolean(settings.adaptiveEscalation),
          pushEnabled: Boolean(settings.mobilePush.enabled),
          pushMode: settings.mobilePush.mode,
          pushSendBriefings: Boolean(settings.mobilePush.sendBriefings),
          pushAwayThresholdSeconds: Math.min(
            600,
            Math.max(10, Math.round(settings.mobilePush.awayThresholdSeconds || 45))
          ),
          pushPrivacyMode: Boolean(settings.mobilePush.privacyMode),
          pausedUntil: settings.pausedUntil ?? null,
          vipSeries,
          mutedSeries,
          vipAttendees,
          updatedAt: now
        },
        session.idToken
      );

      // Read paired devices + existing remote actions + existing upcoming meetings in parallel
      const [devices, remoteActionDocs, existingUpcomingDocs] = await Promise.all([
        this.listDocs(`users/${uid}/devices`, session.idToken),
        this.listDocs(`users/${uid}/eventActions`, session.idToken),
        this.listDocs(`users/${uid}/upcomingMeetings`, session.idToken)
      ]);

      // 1. Bidirectional merge of eventActions
      const remoteByEventId = new Map<string, { action?: string; snoozedUntil?: number | null; snoozeCount?: number; updatedAt?: number }>();
      for (const d of remoteActionDocs) {
        const eid = typeof d.data.eventId === 'string' ? d.data.eventId : '';
        if (!eid) continue;
        remoteByEventId.set(eid, {
          action: typeof d.data.action === 'string' ? d.data.action : undefined,
          snoozedUntil: typeof d.data.snoozedUntil === 'number' ? d.data.snoozedUntil : null,
          snoozeCount: typeof d.data.snoozeCount === 'number' ? d.data.snoozeCount : 0,
          updatedAt: typeof d.data.updatedAt === 'number' ? d.data.updatedAt : 0
        });
      }

      const activeMeetings = meetings.filter(
        (m) =>
          !m.isAllDay &&
          m.userResponseStatus !== 'declined' &&
          m.status !== 'ended' &&
          Date.parse(m.startIso) <= now + 48 * 3600_000
      );

      const syncActionOps: Promise<unknown>[] = [];
      for (const [eid, remote] of remoteByEventId.entries()) {
        const local = this.store.getEventAction(eid);
        if ((remote.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
          this.store.setEventAction(eid, (prev) => ({
            ...prev,
            action: (remote.action as MeetingUserAction | undefined) ?? undefined,
            snoozedUntil: remote.snoozedUntil ?? undefined,
            snoozeCount: Math.max(prev.snoozeCount, remote.snoozeCount ?? 0),
            updatedAt: remote.updatedAt ?? now
          }));
        }
      }

      for (const m of activeMeetings.slice(0, 30)) {
        const local = this.store.getEventAction(m.id);
        const remote = remoteByEventId.get(m.id);
        if (
          (local.action || local.snoozedUntil) &&
          (local.updatedAt ?? 0) > (remote?.updatedAt ?? 0)
        ) {
          syncActionOps.push(
            this.patchDoc(
              `users/${uid}/eventActions/${safeDocId(m.id)}`,
              {
                eventId: m.id,
                action: local.action ?? null,
                snoozedUntil: local.snoozedUntil ?? null,
                snoozeCount: local.snoozeCount,
                updatedAt: local.updatedAt ?? now
              },
              session.idToken
            )
          );
        }
      }

      // 2. Sync upcomingMeetings for Cloud Function background push scheduler (works when laptop sleeps/off)
      const existingUpcomingMap = new Map<string, { name: string; headsUpSent?: boolean; takeoverSent?: boolean }>();
      for (const uDoc of existingUpcomingDocs) {
        const key = uDoc.name.split('/').pop() || '';
        existingUpcomingMap.set(key, {
          name: uDoc.name,
          headsUpSent: Boolean(uDoc.data.headsUpSent),
          takeoverSent: Boolean(uDoc.data.takeoverSent)
        });
      }

      const desiredKeys = new Set<string>();
      const upcomingOps: Promise<unknown>[] = [];

      if (settings.mode === 'google') {
        for (const m of activeMeetings.slice(0, 40)) {
          const docKey = safeDocId(m.id);
          desiredKeys.add(docKey);
          const prevRemote = existingUpcomingMap.get(docKey);
          const safeUrl = sanitizeExternalUrl(m.meetingLink?.url || m.htmlLink) ?? null;

          upcomingOps.push(
            this.patchDoc(
              `users/${uid}/upcomingMeetings/${docKey}`,
              {
                eventId: m.id.slice(0, 290),
                title: m.title.slice(0, 230),
                startMs: Date.parse(m.startIso),
                endMs: Date.parse(m.endIso),
                meetingUrl: safeUrl,
                calendarName: m.calendarName ? m.calendarName.slice(0, 110) : null,
                importanceScore: m.importance.score,
                importanceTier: m.importance.tier,
                missRiskLevel: m.missRisk.level,
                effectiveHeadsUpMin: m.missRisk.effectiveHeadsUpMin,
                effectiveTakeoverMin: m.missRisk.effectiveTakeoverMin,
                muted: m.importance.pinned === 'muted',
                headsUpSent: Boolean(prevRemote?.headsUpSent),
                takeoverSent: Boolean(prevRemote?.takeoverSent),
                updatedAt: now
              },
              session.idToken
            )
          );
        }
      }

      for (const [docKey, info] of existingUpcomingMap.entries()) {
        if (!desiredKeys.has(docKey)) {
          upcomingOps.push(this.deleteByName(info.name, session.idToken).catch(() => undefined));
        }
      }

      await Promise.all([...syncActionOps, ...upcomingOps]);
      this.lastSyncAt = Date.now();
      this.updateStatus({
        signedIn: true,
        uid: session.uid,
        email: session.email,
        registeredDevices: devices.length,
        lastSyncedAt: this.lastSyncAt,
        error: null
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateStatus({ error: msg });
    } finally {
      this.syncing = false;
    }
  }

  async sendPushRequest(payload: FirebasePushRequestPayload): Promise<{ ok: boolean; error?: string }> {
    if (!isFirebaseConfigured()) {
      return { ok: false, error: 'Phone sync is not configured yet.' };
    }
    const session = await this.ensureSession();
    if (!session) {
      return {
        ok: false,
        error: 'Sign in with Google first to sync phone notifications.'
      };
    }

    try {
      const devices = await this.listDocs(`users/${session.uid}/devices`, session.idToken);
      this.updateStatus({ registeredDevices: devices.length });

      if (payload.kind === 'test' && devices.length === 0) {
        return {
          ok: false,
          error:
            'No phone registered yet. Open MeetingPulse on your phone, sign in, and tap Enable Push Alerts.'
        };
      }

      await this.createDoc(
        `users/${session.uid}/pushRequests`,
        {
          status: 'pending',
          kind: payload.kind,
          title: payload.title.slice(0, 150),
          body: payload.body.slice(0, 580),
          url: sanitizeExternalUrl(payload.url) ?? null,
          stage: payload.stage,
          privacyMode: Boolean(payload.privacyMode),
          createdAt: Date.now()
        },
        session.idToken
      );

      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async deleteCloudData(): Promise<{ ok: boolean; error?: string }> {
    if (!isFirebaseConfigured()) {
      return { ok: false, error: 'Phone sync is not configured yet.' };
    }
    const session = await this.ensureSession();
    if (!session) {
      this.signOut();
      return { ok: true };
    }

    try {
      const uid = session.uid;
      const collections = ['devices', 'eventActions', 'upcomingMeetings', 'pushRequests'];
      for (const sub of collections) {
        const docs = await this.listDocs(`users/${uid}/${sub}`, session.idToken);
        await Promise.all(
          docs.map((d) => this.deleteByName(d.name, session.idToken).catch(() => undefined))
        );
      }
      await this.deleteByName(
        `projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/users/${uid}`,
        session.idToken
      ).catch(() => undefined);
      this.signOut();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
}
