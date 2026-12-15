import * as admin from 'firebase-admin';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  buildWebPushMulticastPayload,
  evaluatePushRateLimit,
  MOBILE_APP_URL,
  PushRateLimitState
} from './pushLogic';

admin.initializeApp();
setGlobalOptions({
  region: 'europe-west1',
  maxInstances: 3,
  timeoutSeconds: 30,
  memory: '256MiB'
});

const db = admin.firestore();

interface UserDeviceDoc {
  fcmToken?: string;
}

interface PushRequestDoc {
  status?: string;
  kind?: 'test' | 'alert' | 'briefing';
  title?: string;
  body?: string;
  url?: string | null;
  stage?: 'heads-up' | 'takeover' | 'briefing' | 'test';
  privacyMode?: boolean;
}

interface UpcomingMeetingDoc {
  eventId?: string;
  title?: string;
  startMs?: number;
  endMs?: number;
  meetingUrl?: string | null;
  calendarName?: string | null;
  importanceScore?: number;
  importanceTier?: 'vip' | 'high' | 'normal' | 'low';
  missRiskLevel?: 'high' | 'medium' | 'low';
  effectiveHeadsUpMin?: number;
  effectiveTakeoverMin?: number;
  muted?: boolean;
  headsUpSent?: boolean;
  takeoverSent?: boolean;
}

async function getUserTokens(uid: string): Promise<{ ref: admin.firestore.DocumentReference; token: string }[]> {
  const snap = await db.collection('users').doc(uid).collection('devices').limit(5).get();
  const list: { ref: admin.firestore.DocumentReference; token: string }[] = [];
  for (const docSnap of snap.docs) {
    const data = docSnap.data() as UserDeviceDoc;
    if (typeof data.fcmToken === 'string' && data.fcmToken.trim().length >= 20) {
      list.push({ ref: docSnap.ref, token: data.fcmToken.trim() });
    }
  }
  return list;
}

async function sendToUserDevices(
  uid: string,
  payload: Omit<Parameters<typeof buildWebPushMulticastPayload>[0], 'tokens'>
): Promise<{ status: 'sent' | 'no-devices' | 'error'; sentCount: number; error?: string }> {
  const devices = await getUserTokens(uid);
  if (devices.length === 0) {
    return { status: 'no-devices', sentCount: 0 };
  }

  const message = buildWebPushMulticastPayload({
    ...payload,
    tokens: devices.map((d) => d.token),
    defaultAppUrl: MOBILE_APP_URL
  });

  try {
    const response = await admin.messaging().sendEachForMulticast(message);
    const cleanupOps: Promise<unknown>[] = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success && resp.error) {
        const code = resp.error.code;
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          cleanupOps.push(devices[idx].ref.delete().catch(() => undefined));
        }
      }
    });
    if (cleanupOps.length > 0) {
      await Promise.all(cleanupOps);
    }
    return { status: 'sent', sentCount: response.successCount };
  } catch (err) {
    return {
      status: 'error',
      sentCount: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export const onPushRequestCreated = onDocumentCreated(
  { document: 'users/{uid}/pushRequests/{reqId}', region: 'europe-west1' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const data = snap.data() as PushRequestDoc;
    if (data.status !== 'pending') return;

    const uid = event.params.uid;
    const kind = data.kind || 'alert';
    const rateRef = db.collection('users').doc(uid).collection('_meta').doc('rateLimit');
    const nowMs = Date.now();
    const limitResult = await db.runTransaction(async (tx) => {
      const rateSnap = await tx.get(rateRef);
      const state = rateSnap.exists ? (rateSnap.data() as PushRateLimitState) : undefined;
      const evalRes = evaluatePushRateLimit(state, kind, nowMs);
      if (evalRes.allowed) {
        tx.set(rateRef, evalRes.nextState, { merge: true });
      }
      return evalRes;
    });

    if (!limitResult.allowed) {
      await snap.ref.update({
        status: 'rate-limited',
        sentCount: 0,
        error: limitResult.reason || 'Rate limit exceeded.',
        processedAt: Date.now()
      });
      return;
    }

    const urgent = data.stage === 'takeover' || kind === 'test';
    const result = await sendToUserDevices(uid, {
      title: data.title || 'MeetingPulse',
      body: data.body || '',
      url: data.url,
      tag: `mp-${kind}-${event.params.reqId}`,
      urgent,
      privacyMode: Boolean(data.privacyMode)
    });

    await snap.ref.update({
      status: result.status,
      sentCount: result.sentCount,
      processedAt: Date.now(),
      ...(result.error ? { error: result.error.slice(0, 300) } : {})
    });
  }
);

export const dispatchScheduledMeetingPushes = onSchedule(
  { schedule: 'every 1 minutes', region: 'europe-west1' },
  async () => {
    const nowMs = Date.now();
    // Query only upcomingMeetings starting inside the active alert window across all users
    const windowSnap = await db
      .collectionGroup('upcomingMeetings')
      .where('startMs', '>=', nowMs - 5 * 60_000)
      .where('startMs', '<=', nowMs + 15 * 60_000)
      .limit(500)
      .get();

    if (windowSnap.empty) return;

    const byUid = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    for (const mDoc of windowSnap.docs) {
      const uid = mDoc.ref.parent.parent?.id;
      if (!uid) continue;
      const list = byUid.get(uid) ?? [];
      list.push(mDoc);
      byUid.set(uid, list);
    }

    await Promise.allSettled(
      Array.from(byUid.entries()).map(async ([uid, meetingDocs]) => {
        const [userSnap, actionsSnap] = await Promise.all([
          db.collection('users').doc(uid).get(),
          db.collection('users').doc(uid).collection('eventActions').limit(100).get()
        ]);
        if (!userSnap.exists) return;

        const userData = userSnap.data() as {
          pushEnabled?: boolean;
          pushMode?: 'always' | 'away-or-high-risk' | 'takeover-only';
          pushPrivacyMode?: boolean;
          pausedUntil?: number | null;
        };
        if (!userData.pushEnabled) return;
        if (typeof userData.pausedUntil === 'number' && userData.pausedUntil > nowMs) return;

        const actionMap = new Map<string, { action?: string; snoozedUntil?: number | null }>();
        for (const aDoc of actionsSnap.docs) {
          const d = aDoc.data() as { eventId?: string; action?: string; snoozedUntil?: number | null };
          if (d.eventId) actionMap.set(d.eventId, d);
        }

        const pushMode = userData.pushMode || 'away-or-high-risk';
        const privacyMode = Boolean(userData.pushPrivacyMode);

        for (const mDoc of meetingDocs) {
          const m = mDoc.data() as UpcomingMeetingDoc;
          if (!m.eventId || m.muted || typeof m.startMs !== 'number') continue;

          const act = actionMap.get(m.eventId);
          if (act?.action === 'joined' || act?.action === 'already-in' || act?.action === 'skipped') {
            continue;
          }
          if (typeof act?.snoozedUntil === 'number' && act.snoozedUntil > nowMs) {
            continue;
          }

          const minsUntil = (m.startMs - nowMs) / 60_000;
          const headsUpMin = typeof m.effectiveHeadsUpMin === 'number' ? m.effectiveHeadsUpMin : 3;
          const takeoverMin = typeof m.effectiveTakeoverMin === 'number' ? m.effectiveTakeoverMin : 1;

          const shouldTakeover =
            !m.takeoverSent &&
            minsUntil <= takeoverMin &&
            minsUntil >= -3 &&
            m.importanceTier !== 'low';

          const shouldHeadsUp =
            !shouldTakeover &&
            !m.headsUpSent &&
            pushMode !== 'takeover-only' &&
            minsUntil <= headsUpMin &&
            minsUntil > -3 &&
            (pushMode === 'always' || m.missRiskLevel === 'high' || m.importanceTier === 'vip');

          if (!shouldTakeover && !shouldHeadsUp) continue;

          const stage = shouldTakeover ? 'takeover' : 'heads-up';
          const minsRounded = Math.max(0, Math.round(minsUntil));
          const title =
            stage === 'takeover'
              ? `STARTING NOW: ${m.title || 'Meeting'}`
              : minsRounded <= 1
                ? `Starting in 1m: ${m.title || 'Meeting'}`
                : `In ${minsRounded}m: ${m.title || 'Meeting'}`;
          const body = `${m.calendarName ? `${m.calendarName} · ` : ''}Importance ${m.importanceScore ?? 50} · Risk ${(m.missRiskLevel || 'medium').toUpperCase()}`;

          const res = await sendToUserDevices(uid, {
            title,
            body,
            url: m.meetingUrl,
            tag: `mp-${m.eventId}`,
            urgent: stage === 'takeover',
            privacyMode
          });

          if (res.status === 'sent') {
            await mDoc.ref.update(
              stage === 'takeover'
                ? { takeoverSent: true, headsUpSent: true, updatedAt: Date.now() }
                : { headsUpSent: true, updatedAt: Date.now() }
            );
          }
        }
      })
    );
  }
);

export const cleanupExpiredCloudData = onSchedule(
  { schedule: 'every 24 hours', region: 'europe-west1' },
  async () => {
    const nowMs = Date.now();
    const [expiredMeetingsSnap, oldPushRequestsSnap, oldEventActionsSnap] = await Promise.all([
      db
        .collectionGroup('upcomingMeetings')
        .where('endMs', '<', nowMs - 24 * 3600_000)
        .limit(400)
        .get(),
      db
        .collectionGroup('pushRequests')
        .where('createdAt', '<', nowMs - 7 * 24 * 3600_000)
        .limit(400)
        .get(),
      db
        .collectionGroup('eventActions')
        .where('updatedAt', '<', nowMs - 30 * 24 * 3600_000)
        .limit(400)
        .get()
    ]);

    const deletes: Promise<unknown>[] = [];
    for (const docSnap of expiredMeetingsSnap.docs) {
      deletes.push(docSnap.ref.delete().catch(() => undefined));
    }
    for (const docSnap of oldPushRequestsSnap.docs) {
      deletes.push(docSnap.ref.delete().catch(() => undefined));
    }
    for (const docSnap of oldEventActionsSnap.docs) {
      deletes.push(docSnap.ref.delete().catch(() => undefined));
    }
    if (deletes.length > 0) {
      await Promise.all(deletes);
    }
  }
);
