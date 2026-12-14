import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordMeetingOutcome, scoreMissRisk } from '../src/main/learning';
import { evaluateSchedulerTick } from '../src/main/scheduler';
import { createDefaultLearningState, createDefaultSettings, StateStore } from '../src/main/store';
import { sendMobileNtfyNotification } from '../src/mobile/mobileNotifications';
import { createDefaultLearningState as createMobileLearning } from '../src/mobile/mobileDefaults';
import { mergeMobileSyncPayload, MobilePersistedState } from '../src/mobile/mobileStore';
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

  it('sendMobileNtfyNotification redacts titles & links in privacyMode', async () => {
    const fetchSpy = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('window', {
      location: { origin: 'https://hsimilli.github.io', pathname: '/meeting-pulse/' }
    });

    const res = await sendMobileNtfyNotification({
      serverUrl: 'https://ntfy.sh',
      topic: 'mp-0123456789abcdef',
      title: 'STARTING NOW: Secret Acquisition Review',
      body: 'Join Secret Room',
      url: 'https://meet.google.com/sec-ret-url',
      urgent: true,
      privacyMode: true
    });

    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const callInit = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1];
    const headers = callInit.headers as Record<string, string>;
    expect(headers.Title).toBe('STARTING NOW: Upcoming meeting');
    expect(headers.Title).not.toContain('Secret Acquisition');
    expect(headers.Click).toBe('https://hsimilli.github.io/meeting-pulse/');
    expect(headers.Actions).not.toContain('meet.google.com');
  });

  it('mergeMobileSyncPayload updates mobile timing, ntfy privacy mode, and VIP/muted pins without dropping accounts', () => {
    const baseState: MobilePersistedState = {
      mode: 'google',
      webClientId: 'client-123',
      userEmail: 'alex@acme.com',
      accounts: [
        {
          email: 'alex@acme.com',
          accessToken: 'tok',
          expiresAt: Date.now() + 3600_000,
          selectedCalendarIds: ['primary'],
          calendars: [],
          lastSyncedAt: null,
          error: null
        }
      ],
      learningByMode: {
        demo: createMobileLearning(false),
        google: createMobileLearning(false)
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

    const synced = mergeMobileSyncPayload(baseState, {
      v: 1,
      headsUpMinutes: 4,
      takeoverMinutes: 6,
      mobilePush: {
        enabled: true,
        serverUrl: 'https://ntfy.sh',
        topic: 'mp-fedcba9876543210fedcba9876543210',
        authToken: '',
        mode: 'away-or-high-risk',
        sendBriefings: true,
        awayThresholdSeconds: 45,
        privacyMode: true
      },
      vipSeries: [{ key: 'series:board', label: 'Board Sync' }],
      mutedSeries: [{ key: 'series:chat', label: 'Coffee Chat' }],
      vipAttendees: [{ email: 'ceo@acme.com', displayName: 'CEO' }]
    });

    expect(synced.accounts.length).toBe(1);
    expect(synced.headsUpMinutes).toBe(4);
    expect(synced.takeoverMinutes).toBe(3); // clamped < headsUpMinutes
    expect(synced.ntfyEnabled).toBe(true);
    expect(synced.ntfyPrivacyMode).toBe(true);
    expect(synced.learningByMode.google.series['series:board'].pin).toBe('vip');
    expect(synced.learningByMode.google.series['series:chat'].pin).toBe('muted');
    expect(synced.learningByMode.google.attendees['ceo@acme.com'].pin).toBe('vip');
  });
});
