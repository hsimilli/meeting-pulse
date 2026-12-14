import { describe, expect, it } from 'vitest';
import {
  normalizeSeriesKey,
  recordMeetingOutcome,
  scoreImportance,
  scoreMissRisk,
  togglePin
} from '../src/main/learning';
import { createDefaultLearningState, createDefaultSettings } from '../src/main/store';
import { ActivityContext, CalendarEvent } from '../src/shared/types';

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  const start = new Date('2026-12-14T10:30:00.000Z');
  const end = new Date('2026-12-14T11:00:00.000Z');
  return {
    id: 'ev-1',
    calendarId: 'primary',
    title: 'Weekly Sync',
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    isAllDay: false,
    transparency: 'opaque',
    userResponseStatus: 'accepted',
    attendees: [
      { email: 'me@company.com', self: true, responseStatus: 'accepted' },
      { email: 'colleague@company.com', responseStatus: 'accepted' }
    ],
    meetingLink: { url: 'https://meet.google.com/abc-defg-hij', provider: 'google-meet' },
    ...overrides
  };
}

const idleActivity: ActivityContext = {
  idleSeconds: 5,
  processName: 'Code',
  windowTitle: 'MeetingPulse - Visual Studio Code',
  category: 'deep-focus',
  updatedAt: Date.parse('2026-12-14T10:25:00.000Z')
};

describe('learning engine', () => {
  it('scores external 1:1 organizer meetings significantly higher than optional large meetings', () => {
    const learning = createDefaultLearningState(false);

    const vip1on1 = makeEvent({
      id: 'vip',
      title: 'Client Escalation Review',
      organizerEmail: 'me@company.com',
      attendees: [
        { email: 'me@company.com', self: true, organizer: true, responseStatus: 'accepted' },
        { email: 'buyer@external-client.io', responseStatus: 'accepted' }
      ]
    });

    const optionalLarge = makeEvent({
      id: 'opt',
      title: 'Company Townhall FYI (Optional)',
      userResponseStatus: 'tentative',
      meetingLink: undefined,
      attendees: Array.from({ length: 20 }, (_, i) => ({
        email: i === 0 ? 'me@company.com' : `p${i}@company.com`,
        self: i === 0,
        responseStatus: 'accepted' as const
      }))
    });

    const vipRes = scoreImportance(vip1on1, 'me@company.com', learning);
    const optRes = scoreImportance(optionalLarge, 'me@company.com', learning);

    expect(vipRes.score).toBeGreaterThanOrEqual(80);
    expect(vipRes.tier).toBe('vip');
    expect(optRes.score).toBeLessThan(30);
    expect(optRes.tier).toBe('low');
  });

  it('respects VIP and muted pins', () => {
    const ev = makeEvent({ title: 'Casual Coffee Chat', attendees: [] });
    const seriesKey = normalizeSeriesKey(ev);
    let learning = createDefaultLearningState(false);

    const baseline = scoreImportance(ev, 'me@company.com', learning);
    learning = togglePin(learning, 'series', seriesKey, ev.title, 'vip');
    const pinnedVip = scoreImportance(ev, 'me@company.com', learning);
    learning = togglePin(learning, 'series', seriesKey, ev.title, 'muted');
    const pinnedMuted = scoreImportance(ev, 'me@company.com', learning);

    expect(pinnedVip.score).toBeGreaterThan(baseline.score);
    expect(pinnedVip.pinned).toBe('vip');
    expect(pinnedMuted.score).toBeLessThan(baseline.score);
    expect(pinnedMuted.tier).toBe('low');
  });

  it('detects high miss-risk from back-to-back calls + deep focus and adapts lead time earlier', () => {
    const learning = createDefaultLearningState(false);
    const settings = createDefaultSettings();
    const nowMs = Date.parse('2026-12-14T10:26:00.000Z');

    const prev = makeEvent({
      id: 'prev',
      startIso: '2026-12-14T10:00:00.000Z',
      endIso: '2026-12-14T10:30:00.000Z'
    });
    const next = makeEvent({
      id: 'next',
      startIso: '2026-12-14T10:30:00.000Z',
      endIso: '2026-12-14T11:00:00.000Z'
    });

    const risk = scoreMissRisk(
      next,
      [prev, next],
      idleActivity,
      learning,
      settings,
      1,
      85,
      nowMs
    );

    expect(risk.level).toBe('high');
    expect(risk.score).toBeGreaterThanOrEqual(65);
    expect(risk.effectiveHeadsUpMin).toBeGreaterThan(settings.headsUpMinutes);
    expect(risk.effectiveTakeoverMin).toBeGreaterThanOrEqual(settings.takeoverMinutes);
  });

  it('learns lateness and skip preferences from recorded outcomes', () => {
    let learning = createDefaultLearningState(false);
    const ev = makeEvent({
      id: 'recurring-standup',
      recurringEventId: 'rec-standup',
      startIso: '2026-12-14T09:00:00.000Z',
      endIso: '2026-12-14T09:15:00.000Z'
    });

    // Join 3 minutes late twice
    learning = recordMeetingOutcome(
      learning,
      ev,
      'joined',
      65,
      50,
      Date.parse('2026-12-14T09:03:00.000Z')
    );
    learning = recordMeetingOutcome(
      learning,
      ev,
      'joined',
      65,
      50,
      Date.parse('2026-12-14T09:02:30.000Z')
    );

    const seriesKey = normalizeSeriesKey(ev);
    expect(learning.series[seriesKey].joinedCount).toBe(2);
    expect(learning.series[seriesKey].lateCount).toBe(2);
    expect(learning.history).toHaveLength(2);
  });

  it('does not treat user secondary connected email or gmail peers as corporate external clients', () => {
    const learning = createDefaultLearningState(false);

    const selfInvitedWorkEvent = makeEvent({
      accountEmail: 'hans@circuskitchens.com',
      attendees: [
        { email: 'hans@circuskitchens.com', self: true, responseStatus: 'accepted' },
        { email: 'hans@gmail.com', responseStatus: 'accepted' },
        { email: 'teammate@circuskitchens.com', responseStatus: 'accepted' }
      ]
    });
    const resWork = scoreImportance(
      selfInvitedWorkEvent,
      ['hans@circuskitchens.com', 'hans@gmail.com'],
      learning
    );
    expect(resWork.reasons).not.toContain('External participants');

    const personalEvent = makeEvent({
      accountEmail: 'hans@gmail.com',
      attendees: [
        { email: 'hans@gmail.com', self: true, responseStatus: 'accepted' },
        { email: 'friend@yahoo.com', responseStatus: 'accepted' }
      ]
    });
    const resPersonal = scoreImportance(
      personalEvent,
      ['hans@circuskitchens.com', 'hans@gmail.com'],
      learning
    );
    expect(resPersonal.reasons).not.toContain('External participants');
  });

  it('forces score 0 on muted high-importance meetings and preserves mute pin on all-day/free events', () => {
    let learning = createDefaultLearningState(false);

    const vip1on1 = makeEvent({
      id: 'vip-to-mute',
      title: 'Client Escalation 1:1',
      organizerEmail: 'me@company.com',
      attendees: [
        { email: 'me@company.com', self: true, organizer: true, responseStatus: 'accepted' },
        { email: 'buyer@external.io', responseStatus: 'accepted' }
      ]
    });

    const freeBlock = makeEvent({
      id: 'free-block',
      title: 'Lunch Hold',
      transparency: 'transparent',
      isAllDay: false
    });

    learning = togglePin(learning, 'series', normalizeSeriesKey(vip1on1), vip1on1.title, 'muted');
    learning = togglePin(learning, 'series', normalizeSeriesKey(freeBlock), freeBlock.title, 'muted');

    const mutedVip = scoreImportance(vip1on1, 'me@company.com', learning);
    expect(mutedVip.score).toBe(0);
    expect(mutedVip.tier).toBe('low');
    expect(mutedVip.pinned).toBe('muted');

    const mutedFree = scoreImportance(freeBlock, 'me@company.com', learning);
    expect(mutedFree.score).toBe(0);
    expect(mutedFree.pinned).toBe('muted');
  });
});
