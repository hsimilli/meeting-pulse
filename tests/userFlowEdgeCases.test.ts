import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordMeetingOutcome, scoreMissRisk } from '../src/main/learning';
import { evaluateSchedulerTick } from '../src/main/scheduler';
import { createDefaultLearningState, createDefaultSettings, StateStore } from '../src/main/store';
import { resolveHeadsUpBounds, resolveMiniBarBounds } from '../src/main/windowBounds';
import { buildWebPushMulticastPayload } from '../functions/src/pushLogic';
import { CloudEventAction, CloudUpcomingMeeting, selectUpcomingActionableMeetings } from '../src/mobile/cloudMeetings';
import { getNextActionableMeeting } from '../src/renderer/utils';
import { fetchGoogleEvents } from '../src/shared/calendarApi';
import { ActivityContext, CalendarEvent, EnrichedMeeting } from '../src/shared/types';

function makeEvent(id: string, offsetMin: number, durationMin = 30, nowMs = Date.UTC(2026, 11, 14, 15, 0, 0)): CalendarEvent {
  const start = nowMs + offsetMin * 60_000;
  return {
    id,
    calendarId: 'primary',
    calendarName: 'Work',
    title: `Meeting ${id}`,
    startIso: new Date(start).toISOString(),
    endIso: new Date(start + durationMin * 60_000).toISOString(),
    isAllDay: false,
    userResponseStatus: 'accepted',
    attendees: [
      { email: 'alex@acme.com', self: true, organizer: true, responseStatus: 'accepted' },
      { email: 'partner@client.io', responseStatus: 'accepted' }
    ],
    meetingLink: { url: 'https://meet.google.com/aaa-bbbb-ccc', provider: 'google-meet' }
  };
}

const idleActivity: ActivityContext = {
  idleSeconds: 5,
  processName: 'code',
  windowTitle: 'VS Code',
  category: 'deep-focus',
  updatedAt: Date.UTC(2026, 11, 14, 15, 0, 0)
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('v1.3 user flow & edge-case fixes', () => {
  it('getNextActionableMeeting skips joined and already-in meetings during back-to-back days', () => {
    const baseMeeting: EnrichedMeeting = {
      ...makeEvent('a', 0),
      importance: { score: 80, tier: 'vip', reasons: [] },
      missRisk: { score: 50, level: 'medium', reasons: [], effectiveHeadsUpMin: 3, effectiveTakeoverMin: 1 },
      seriesKey: 'title:a',
      status: 'live',
      snoozeCount: 0,
      userAction: 'joined'
    };
    const nextMeeting: EnrichedMeeting = {
      ...makeEvent('b', 10),
      importance: { score: 70, tier: 'high', reasons: [] },
      missRisk: { score: 40, level: 'medium', reasons: [], effectiveHeadsUpMin: 3, effectiveTakeoverMin: 1 },
      seriesKey: 'title:b',
      status: 'upcoming',
      snoozeCount: 0
    };

    expect(getNextActionableMeeting([baseMeeting, nextMeeting])?.id).toBe('b');
    expect(getNextActionableMeeting([{ ...baseMeeting, userAction: 'already-in' }, nextMeeting])?.id).toBe('b');
  });

  it('snoozed meeting re-triggers after snoozedUntil expires, even up to 10 min after start', () => {
    const nowMs = Date.UTC(2026, 11, 14, 15, 0, 0);
    const settings = { ...createDefaultSettings(), headsUpMinutes: 3, takeoverMinutes: 1 };
    const learning = createDefaultLearningState(false);

    // Started 6 minutes ago, previously snoozed once and expired 5s ago; event still ongoing
    const lateEvent = makeEvent('late-snooze', -6, 30, nowMs);
    const res = evaluateSchedulerTick({
      events: [lateEvent],
      activity: { ...idleActivity, updatedAt: nowMs },
      learning,
      settings,
      eventActions: {
        'late-snooze': {
          snoozeCount: 1,
          snoozedUntil: nowMs - 5_000,
          headsUpFired: true,
          takeoverFired: false
        }
      },
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs
    });

    expect(res.alertToFire?.stage).toBe('takeover');
    expect(res.alertToFire?.meeting.id).toBe('late-snooze');
  });

  it('allows an imminent takeover on Meeting B to preempt an active heads-up on Meeting A', () => {
    const nowMs = Date.UTC(2026, 11, 14, 15, 0, 0);
    const settings = { ...createDefaultSettings(), headsUpMinutes: 5, takeoverMinutes: 1, adaptiveEscalation: false };
    const learning = createDefaultLearningState(false);

    const meetingA = makeEvent('A', 4, 30, nowMs);
    const meetingB = makeEvent('B', 0.5, 30, nowMs);

    const activeHeadsUpOnA = {
      meeting: {
        ...meetingA,
        importance: { score: 75, tier: 'high' as const, reasons: [] },
        missRisk: { score: 45, level: 'medium' as const, reasons: [], effectiveHeadsUpMin: 5, effectiveTakeoverMin: 1 },
        seriesKey: 'title:a',
        status: 'upcoming' as const,
        snoozeCount: 0
      },
      stage: 'heads-up' as const,
      triggeredAt: nowMs - 10_000
    };

    const res = evaluateSchedulerTick({
      events: [meetingB, meetingA],
      activity: { ...idleActivity, updatedAt: nowMs },
      learning,
      settings,
      eventActions: {
        A: { snoozeCount: 0, headsUpFired: true }
      },
      lastBriefingDateKeys: {},
      activeAlert: activeHeadsUpOnA,
      nowMs
    });

    expect(res.alertToFire?.meeting.id).toBe('B');
    expect(res.alertToFire?.stage).toBe('takeover');
  });

  it('clamps extreme early join offsets in recordMeetingOutcome EMA & enforces takeover < headsUp', () => {
    const nowMs = Date.UTC(2026, 11, 14, 10, 0, 0);
    // Meeting is 3 hours in the future (-10800s); clicking Join early should clamp EMA contribution to -300s
    const ev = makeEvent('early-click', 180, 30, nowMs);
    const updated = recordMeetingOutcome(createDefaultLearningState(false), ev, 'joined', 70, 30, nowMs);
    expect(updated.series['title:meeting-early-click'].emaLateSeconds).toBe(-300);

    // Enforces takeover < headsUp in scoreMissRisk even without adaptiveEscalation
    const misconfigured = { ...createDefaultSettings(), headsUpMinutes: 3, takeoverMinutes: 5, adaptiveEscalation: false };
    const risk = scoreMissRisk(ev, [ev], idleActivity, updated, misconfigured, 0, 70, nowMs);
    expect(risk.effectiveTakeoverMin).toBeLessThan(risk.effectiveHeadsUpMin);

    // Enforces takeover < headsUp and clearEventAction in StateStore
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-v13-store-'));
    const store = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });
    const saved = store.updateSettings({ headsUpMinutes: 2, takeoverMinutes: 4 });
    expect(saved.takeoverMinutes).toBe(1);

    store.setEventAction('evt-undo', () => ({ snoozeCount: 0, action: 'skipped' }));
    expect(store.getEventAction('evt-undo').action).toBe('skipped');
    store.clearEventAction('evt-undo');
    expect(store.getEventAction('evt-undo').action).toBeUndefined();
  });

  it('fetchGoogleEvents tolerates partial 404 calendar failures but still fails on 401', async () => {
    const cals = [
      { id: 'primary', summary: 'Primary', primary: true },
      { id: 'stale-shared', summary: 'Shared' }
    ];

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('stale-shared')) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'ok-1',
              summary: 'Primary Standup',
              start: { dateTime: '2026-12-14T15:00:00Z' },
              end: { dateTime: '2026-12-14T15:30:00Z' }
            }
          ]
        }),
        { status: 200 }
      );
    }));

    const events = await fetchGoogleEvents(
      'tok',
      cals,
      ['primary', 'stale-shared'],
      '2026-12-14T00:00:00Z',
      '2026-12-15T00:00:00Z',
      'user@acme.com'
    );
    expect(events.length).toBe(1);
    expect(events[0].title).toBe('Primary Standup');

    // Now simulate 401 on one calendar -> must reject so token refresh runs
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unauthorized', { status: 401 })));
    await expect(
      fetchGoogleEvents('tok', cals, ['primary'], '2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z')
    ).rejects.toThrow(/401/);
  });

  it('buildWebPushMulticastPayload redacts titles & links in privacyMode and strips unsafe URLs', () => {
    const payload = buildWebPushMulticastPayload({
      tokens: ['token-alpha-0123456789abcdef'],
      title: 'STARTING NOW: Secret Acquisition Review',
      body: 'Join Secret Room',
      url: 'https://meet.google.com/sec-ret-url',
      urgent: true,
      privacyMode: true
    });

    expect(payload.data.title).toBe('STARTING NOW: Upcoming meeting');
    expect(payload.data.title).not.toContain('Secret Acquisition');
    expect(payload.data.url).toBe('https://meeting-pulse-app.web.app/');
    expect(payload.webpush.fcmOptions.link).toBe('https://meeting-pulse-app.web.app/');

    const unsafeUrlPayload = buildWebPushMulticastPayload({
      tokens: ['token-beta-0123456789abcdef'],
      title: 'Team Sync',
      body: 'Join now',
      url: 'javascript:alert(1)',
      urgent: false,
      privacyMode: false
    });
    expect(unsafeUrlPayload.data.url).toBe('https://meeting-pulse-app.web.app/');
  });

  it('selectUpcomingActionableMeetings filters muted/ended/handled events and sorts by startMs', () => {
    const nowMs = Date.UTC(2026, 11, 14, 15, 0, 0);
    const base = {
      endMs: nowMs + 1_800_000,
      importanceScore: 70,
      importanceTier: 'high' as const,
      missRiskLevel: 'medium' as const,
      muted: false
    };
    const meetings: CloudUpcomingMeeting[] = [
      { ...base, eventId: 'ended', title: 'Ended', startMs: nowMs - 3_600_000, endMs: nowMs - 60_000 },
      { ...base, eventId: 'muted', title: 'Muted', startMs: nowMs + 60_000, muted: true },
      { ...base, eventId: 'joined', title: 'Joined', startMs: nowMs + 120_000 },
      { ...base, eventId: 'skipped', title: 'Skipped', startMs: nowMs + 180_000 },
      { ...base, eventId: 'later', title: 'Later Standup', startMs: nowMs + 1_200_000 },
      { ...base, eventId: 'next', title: 'VIP Board Sync', startMs: nowMs + 300_000, importanceTier: 'vip' }
    ];
    const actions: Record<string, CloudEventAction> = {
      joined: { action: 'joined', snoozeCount: 0, updatedAt: nowMs },
      skipped: { action: 'skipped', snoozeCount: 0, updatedAt: nowMs }
    };

    const result = selectUpcomingActionableMeetings(meetings, actions, nowMs);
    expect(result.map((m) => m.eventId)).toEqual(['next', 'later']);
  });

  it('persists Mini-Bar position across restarts and clamps safely to connected displays', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-minibar-pos-'));
    const store1 = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });
    expect(store1.getMiniBarPosition()).toBeNull();

    store1.setMiniBarPosition({ x: 2150, y: 120 });
    const store2 = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });
    expect(store2.getMiniBarPosition()).toEqual({ x: 2150, y: 120 });

    const primary = { x: 0, y: 0, width: 1920, height: 1040 };
    const secondary = { x: 1920, y: 0, width: 1920, height: 1040 };

    // Keeps user-dragged position on secondary display
    const onSecond = resolveMiniBarBounds(
      store2.getMiniBarPosition(),
      [{ workArea: primary }, { workArea: secondary }],
      primary
    );
    expect(onSecond).toEqual({ x: 2150, y: 120, width: 440, height: 50 });

    // Falls back cleanly to primary top-center if secondary monitor is disconnected
    const unplugged = resolveMiniBarBounds(
      store2.getMiniBarPosition(),
      [{ workArea: primary }],
      primary
    );
    expect(unplugged).toEqual({ x: 740, y: 8, width: 440, height: 50 });

    // Reminder card position persists cleanly and falls back to top-right
    store2.setHeadsUpPosition({ x: 2400, y: 80 });
    const store3 = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });
    expect(store3.getHeadsUpPosition()).toEqual({ x: 2400, y: 80 });
    expect(
      resolveHeadsUpBounds(
        store3.getHeadsUpPosition(),
        [{ workArea: primary }, { workArea: secondary }],
        primary
      )
    ).toEqual({ x: 2400, y: 80, width: 430, height: 248 });
    expect(
      resolveHeadsUpBounds(store3.getHeadsUpPosition(), [{ workArea: primary }], primary)
    ).toEqual({ x: 1472, y: 18, width: 430, height: 248 });
  });
});
