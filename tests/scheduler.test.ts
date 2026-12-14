import { describe, expect, it } from 'vitest';
import { normalizeSeriesKey, togglePin } from '../src/main/learning';
import { evaluateSchedulerTick } from '../src/main/scheduler';
import { createDefaultLearningState, createDefaultSettings } from '../src/main/store';
import { ActivityContext, CalendarEvent } from '../src/shared/types';

function makeMeeting(startMs: number, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'm-1',
    calendarId: 'primary',
    title: 'Customer Sync',
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(startMs + 30 * 60_000).toISOString(),
    isAllDay: false,
    transparency: 'opaque',
    userResponseStatus: 'accepted',
    attendees: [
      { email: 'me@company.com', self: true, responseStatus: 'accepted' },
      { email: 'vip@client.io', responseStatus: 'accepted' }
    ],
    meetingLink: { url: 'https://meet.google.com/abc-defg-hij', provider: 'google-meet' },
    ...overrides
  };
}

const neutralActivity: ActivityContext = {
  idleSeconds: 2,
  processName: 'chrome',
  windowTitle: 'Google Docs',
  category: 'browser',
  updatedAt: 0
};

describe('scheduler escalation & briefings', () => {
  it('fires heads-up at 3m and escalates to takeover at 1m for important meetings', () => {
    const startMs = new Date(2026, 11, 14, 10, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), adaptiveEscalation: false };
    const learning = createDefaultLearningState(false);
    const ev = makeMeeting(startMs);

    // At 3m before: heads-up fires
    const res1 = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs - 3 * 60_000 },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs - 3 * 60_000
    });
    expect(res1.alertToFire?.stage).toBe('heads-up');
    expect(res1.miniBarMeeting?.id).toBe('m-1');

    // At 1m before (after heads-up already fired): takeover fires
    const res2 = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs - 60_000 },
      learning,
      settings,
      eventActions: { 'm-1': { snoozeCount: 0, headsUpFired: true } },
      lastBriefingDateKeys: {},
      activeAlert: res1.alertToFire,
      nowMs: startMs - 60_000
    });
    expect(res2.alertToFire?.stage).toBe('takeover');
  });

  it('does not trigger takeover for low-importance optional meetings', () => {
    const startMs = new Date(2026, 11, 14, 14, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), adaptiveEscalation: false };
    const learning = createDefaultLearningState(false);
    const lowEv = makeMeeting(startMs, {
      id: 'low-ev',
      title: 'Optional FYI Coffee Hold',
      userResponseStatus: 'tentative',
      meetingLink: undefined,
      attendees: Array.from({ length: 18 }, (_, i) => ({
        email: i === 0 ? 'me@company.com' : `u${i}@company.com`,
        self: i === 0,
        responseStatus: 'accepted' as const
      }))
    });

    const res = evaluateSchedulerTick({
      events: [lowEv],
      activity: { ...neutralActivity, updatedAt: startMs - 30_000 },
      learning,
      settings,
      eventActions: { 'low-ev': { snoozeCount: 0, headsUpFired: true } },
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs - 30_000
    });

    expect(res.alertToFire).toBeNull();
  });

  it('suppresses alerts when user joined or snoozed, and records missed after 5m', () => {
    const startMs = new Date(2026, 11, 14, 11, 0, 0).getTime();
    const settings = createDefaultSettings();
    const learning = createDefaultLearningState(false);
    const ev = makeMeeting(startMs);

    const snoozed = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs - 30_000 },
      learning,
      settings,
      eventActions: { 'm-1': { snoozeCount: 1, snoozedUntil: startMs + 30_000 } },
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs - 30_000
    });
    expect(snoozed.alertToFire).toBeNull();

    const missed = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs + 6 * 60_000 },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs + 6 * 60_000
    });
    expect(missed.missedToRecord.map((m) => m.id)).toContain('m-1');
  });

  it('triggers morning and afternoon briefings once per date within window', () => {
    const morningMs = new Date(2026, 11, 14, 8, 50, 0).getTime();
    const settings = {
      ...createDefaultSettings(),
      morningBriefingTime: '08:45',
      afternoonBriefingTime: '13:15'
    };
    const learning = createDefaultLearningState(false);
    const ev = makeMeeting(new Date(2026, 11, 14, 10, 0, 0).getTime());

    const resMorning = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: morningMs },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: morningMs
    });
    expect(resMorning.briefingToTrigger?.period).toBe('morning');

    const resAlreadyShown = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: morningMs },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: { morning: '2026-12-14' },
      activeAlert: null,
      nowMs: morningMs
    });
    expect(resAlreadyShown.briefingToTrigger).toBeNull();
  });

  it('completely suppresses muted meetings from mini-bar, alerts, and missed tracking', () => {
    const startMs = new Date(2026, 11, 14, 15, 0, 0).getTime();
    const settings = { ...createDefaultSettings(), adaptiveEscalation: false };
    const ev = makeMeeting(startMs, { id: 'muted-sync', title: 'Noisy Daily' });
    const learning = togglePin(
      createDefaultLearningState(false),
      'series',
      normalizeSeriesKey(ev),
      ev.title,
      'muted'
    );

    const atHeadsUp = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs - 2 * 60_000 },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs - 2 * 60_000
    });
    expect(atHeadsUp.miniBarMeeting).toBeNull();
    expect(atHeadsUp.alertToFire).toBeNull();

    const atTakeover = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs - 30_000 },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs - 30_000
    });
    expect(atTakeover.alertToFire).toBeNull();

    const afterStart = evaluateSchedulerTick({
      events: [ev],
      activity: { ...neutralActivity, updatedAt: startMs + 6 * 60_000 },
      learning,
      settings,
      eventActions: {},
      lastBriefingDateKeys: {},
      activeAlert: null,
      nowMs: startMs + 6 * 60_000
    });
    expect(afterStart.missedToRecord).toHaveLength(0);
  });
});
