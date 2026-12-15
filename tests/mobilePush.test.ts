import { describe, expect, it } from 'vitest';
import {
  buildWebPushMulticastPayload,
  evaluatePushRateLimit,
  MAX_PUSHES_PER_HOUR,
  TEST_PUSH_COOLDOWN_MS
} from '../functions/src/pushLogic';
import {
  buildFirebaseAlertPayload,
  buildFirebaseBriefingPayload,
  shouldSendMobilePush
} from '../src/main/mobilePush';
import { isNewerRemoteBuild } from '../src/mobile/mobileNotifications';
import { ActivityContext, EnrichedMeeting, MobilePushSettings } from '../src/shared/types';

function makeMeeting(overrides: Partial<EnrichedMeeting> = {}): EnrichedMeeting {
  return {
    id: 'm-1',
    calendarId: 'primary',
    calendarName: 'Work',
    title: 'Product Launch Sync',
    startIso: '2026-12-14T15:00:00.000Z',
    endIso: '2026-12-14T15:30:00.000Z',
    isAllDay: false,
    attendees: [],
    meetingLink: { url: 'https://meet.google.com/abc-defg-hij', provider: 'google-meet' },
    importance: { score: 65, tier: 'high', reasons: ['Small group'], pinned: null },
    missRisk: {
      score: 42,
      level: 'medium',
      reasons: ['Back-to-back'],
      effectiveHeadsUpMin: 3,
      effectiveTakeoverMin: 1
    },
    seriesKey: 'title:product-launch-sync',
    status: 'upcoming',
    snoozeCount: 0,
    ...overrides
  };
}

const activeAtDesk: ActivityContext = {
  idleSeconds: 5,
  processName: 'chrome',
  windowTitle: 'Chrome',
  category: 'browser',
  updatedAt: Date.now()
};

const awayFromDesk: ActivityContext = {
  ...activeAtDesk,
  idleSeconds: 90,
  category: 'idle'
};

const basePush: MobilePushSettings = {
  enabled: true,
  mode: 'away-or-high-risk',
  sendBriefings: true,
  awayThresholdSeconds: 45,
  privacyMode: false
};

describe('mobile push notifications (Firebase FCM)', () => {
  it('respects push mode, away threshold, VIP/high-risk, and mute suppression', () => {
    const normalMeeting = makeMeeting();
    expect(
      shouldSendMobilePush({ ...basePush, enabled: false }, 'takeover', normalMeeting, awayFromDesk)
    ).toBe(false);

    // away-or-high-risk: skips heads-up if user is actively at laptop & medium risk
    expect(shouldSendMobilePush(basePush, 'heads-up', normalMeeting, activeAtDesk)).toBe(false);
    // triggers heads-up if user is idle/away
    expect(shouldSendMobilePush(basePush, 'heads-up', normalMeeting, awayFromDesk)).toBe(true);
    // triggers heads-up if meeting is high risk or VIP even while at desk
    expect(
      shouldSendMobilePush(
        basePush,
        'heads-up',
        makeMeeting({ missRisk: { ...normalMeeting.missRisk, level: 'high', score: 75 } }),
        activeAtDesk
      )
    ).toBe(true);
    // always triggers at takeover
    expect(shouldSendMobilePush(basePush, 'takeover', normalMeeting, activeAtDesk)).toBe(true);

    // always mode triggers on heads-up too
    expect(
      shouldSendMobilePush({ ...basePush, mode: 'always' }, 'heads-up', normalMeeting, activeAtDesk)
    ).toBe(true);

    // takeover-only mode skips heads-up even when away
    expect(
      shouldSendMobilePush(
        { ...basePush, mode: 'takeover-only' },
        'heads-up',
        normalMeeting,
        awayFromDesk
      )
    ).toBe(false);

    // muted meetings never push
    expect(
      shouldSendMobilePush(
        { ...basePush, mode: 'always' },
        'takeover',
        makeMeeting({ importance: { score: 0, tier: 'low', reasons: ['Muted'], pinned: 'muted' } }),
        awayFromDesk
      )
    ).toBe(false);
  });

  it('builds Firebase alert and briefing payloads cleanly with meeting join URLs', () => {
    const payload = buildFirebaseAlertPayload(
      basePush,
      'takeover',
      makeMeeting(),
      'https://meeting-pulse-app.web.app/',
      Date.parse('2026-12-14T14:59:00.000Z')
    );

    expect(payload.kind).toBe('alert');
    expect(payload.stage).toBe('takeover');
    expect(payload.title).toBe('STARTING NOW: Product Launch Sync');
    expect(payload.url).toBe('https://meet.google.com/abc-defg-hij');
    expect(payload.privacyMode).toBe(false);

    const briefing = buildFirebaseBriefingPayload(basePush, {
      period: 'morning',
      generatedAt: Date.now(),
      meetings: [makeMeeting()],
      stats: {
        total: 3,
        highImportance: 1,
        highRisk: 1,
        nextFreeWindowLabel: '45m at 16:00'
      }
    });
    expect(briefing.kind).toBe('briefing');
    expect(briefing.title).toContain('Morning');
    expect(briefing.body).toContain('Product Launch Sync');
  });

  it('redacts meeting titles and join links in Firebase push payloads when privacyMode is enabled', () => {
    const payload = buildFirebaseAlertPayload(
      { ...basePush, privacyMode: true },
      'takeover',
      makeMeeting({ title: 'Confidential Board Acquisition' }),
      'https://meeting-pulse-app.web.app/',
      Date.parse('2026-12-14T14:59:00.000Z')
    );

    expect(payload.title).toBe('STARTING NOW: Upcoming meeting');
    expect(payload.title).not.toContain('Confidential Board');
    expect(payload.body).not.toContain('Confidential Board');
    expect(payload.url).toBe('https://meeting-pulse-app.web.app/');

    const fcmMsg = buildWebPushMulticastPayload({
      tokens: ['fcm-token-12345678901234567890'],
      title: 'STARTING NOW: Confidential Board Acquisition',
      body: 'Join room now',
      url: 'https://meet.google.com/secret',
      urgent: true,
      privacyMode: true
    });
    expect(fcmMsg.data.title).toBe('STARTING NOW: Upcoming meeting');
    expect(fcmMsg.data.url).toBe('https://meeting-pulse-app.web.app/');
    expect(fcmMsg.data.urgent).toBe('1');
    expect(fcmMsg.webpush.headers.Urgency).toBe('high');
  });

  it('detects newer mobile remote builds cleanly', () => {
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', '2026-12-14T15:05:00.000Z')).toBe(true);
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', '2026-12-14T15:00:00.000Z')).toBe(false);
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', undefined)).toBe(false);
  });

  it('enforces 15s test push cooldown and 30/hr per-user Blaze ceiling', () => {
    const hour0 = Date.UTC(2026, 11, 15, 10, 0, 0);
    const first = evaluatePushRateLimit(undefined, 'test', hour0);
    expect(first.allowed).toBe(true);
    expect(first.nextState.hourCount).toBe(1);

    // Repeating test push inside cooldown is blocked
    const tooSoon = evaluatePushRateLimit(first.nextState, 'test', hour0 + TEST_PUSH_COOLDOWN_MS - 1000);
    expect(tooSoon.allowed).toBe(false);
    expect(tooSoon.reason).toContain('15 seconds');

    // Alert push inside same hour still allowed until ceiling
    let state = first.nextState;
    for (let i = 1; i < MAX_PUSHES_PER_HOUR; i += 1) {
      const step = evaluatePushRateLimit(state, 'alert', hour0 + i * 20_000);
      expect(step.allowed).toBe(true);
      state = step.nextState;
    }

    // 31st push in the same hour is blocked
    const capped = evaluatePushRateLimit(state, 'alert', hour0 + 35 * 60_000);
    expect(capped.allowed).toBe(false);
    expect(capped.reason).toContain('30/hour');

    // Next hour resets bucket cleanly
    const nextHour = evaluatePushRateLimit(state, 'alert', hour0 + 3_600_000);
    expect(nextHour.allowed).toBe(true);
    expect(nextHour.nextState.hourCount).toBe(1);
  });
});
