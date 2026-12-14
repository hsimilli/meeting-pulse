import { describe, expect, it } from 'vitest';
import { buildNtfyAlertRequest, shouldSendMobilePush } from '../src/main/mobilePush';
import { generateMobileTopic } from '../src/main/store';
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
  serverUrl: 'https://ntfy.sh',
  topic: 'mp-secret-topic-123',
  authToken: '',
  mode: 'away-or-high-risk',
  sendBriefings: true,
  awayThresholdSeconds: 45,
  privacyMode: false
};

describe('mobile push notifications (ntfy)', () => {
  it('respects push mode, away threshold, VIP/high-risk, and mute suppression', () => {
    const normalMeeting = makeMeeting();
    expect(shouldSendMobilePush({ ...basePush, enabled: false }, 'takeover', normalMeeting, awayFromDesk)).toBe(false);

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

  it('builds ntfy request with priority, 1-tap Join action, and click URL', () => {
    const req = buildNtfyAlertRequest(
      { ...basePush, authToken: 'tk_abc' },
      'takeover',
      makeMeeting(),
      'https://hsimilli.github.io/meeting-pulse/',
      Date.parse('2026-12-14T14:59:00.000Z')
    );

    expect(req.url).toBe('https://ntfy.sh/mp-secret-topic-123');
    expect(req.headers.Priority).toBe('5');
    expect(req.headers.Title).toBe('STARTING NOW: Product Launch Sync');
    expect(req.headers.Click).toBe('https://meet.google.com/abc-defg-hij');
    expect(req.headers.Actions).toContain('Join Meeting');
    expect(req.headers.Actions).toContain('https://hsimilli.github.io/meeting-pulse/');
    expect(req.headers.Authorization).toBe('Bearer tk_abc');
  });

  it('redacts meeting titles and join links when privacyMode is enabled', () => {
    const req = buildNtfyAlertRequest(
      { ...basePush, privacyMode: true },
      'takeover',
      makeMeeting({ title: 'Confidential Board Acquisition' }),
      'https://hsimilli.github.io/meeting-pulse/',
      Date.parse('2026-12-14T14:59:00.000Z')
    );

    expect(req.headers.Title).toBe('STARTING NOW: Upcoming meeting');
    expect(req.headers.Title).not.toContain('Confidential Board');
    expect(req.body).not.toContain('Confidential Board');
    expect(req.headers.Click).toBe('https://hsimilli.github.io/meeting-pulse/');
    expect(req.headers.Actions).not.toContain('meet.google.com');
  });

  it('generates 128-bit high-entropy mobile topics', () => {
    const t1 = generateMobileTopic();
    const t2 = generateMobileTopic();
    expect(t1).toMatch(/^mp-[0-9a-f]{32}$/);
    expect(t1).not.toBe(t2);
  });

  it('detects newer mobile remote builds cleanly', () => {
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', '2026-12-14T15:05:00.000Z')).toBe(true);
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', '2026-12-14T15:00:00.000Z')).toBe(false);
    expect(isNewerRemoteBuild('2026-12-14T15:00:00.000Z', undefined)).toBe(false);
  });
});
