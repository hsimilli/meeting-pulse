import { LearningState, MeetingUserAction } from '../shared/types';

export interface EventActionState {
  action?: MeetingUserAction;
  snoozedUntil?: number;
  snoozeCount: number;
  headsUpFired?: boolean;
  takeoverFired?: boolean;
  missedRecorded?: boolean;
  updatedAt?: number;
}

export function createDefaultLearningState(includeDemoSeed = false): LearningState {
  if (!includeDemoSeed) {
    return {
      timeSlots: {},
      series: {},
      attendees: {},
      history: []
    };
  }

  const now = Date.now();
  return {
    timeSlots: {
      'early-morning': { totalEvents: 5, lateCount: 1, missedCount: 0, emaLateSeconds: -12 },
      'late-morning': { totalEvents: 8, lateCount: 4, missedCount: 1, emaLateSeconds: 78 },
      'early-afternoon': { totalEvents: 6, lateCount: 3, missedCount: 0, emaLateSeconds: 54 },
      'late-afternoon': { totalEvents: 4, lateCount: 1, missedCount: 0, emaLateSeconds: 18 }
    },
    series: {
      'series:weekly-acme-client-sync': {
        key: 'series:weekly-acme-client-sync',
        label: 'Client Escalation & Launch Sync',
        joinedCount: 6,
        skippedCount: 0,
        lateCount: 3,
        emaLateSeconds: 65,
        pin: 'vip',
        lastUpdated: now - 86400_000
      }
    },
    attendees: {},
    history: []
  };
}
