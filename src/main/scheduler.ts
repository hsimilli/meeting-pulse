import {
  ActivityContext,
  AlertPayload,
  AppSettings,
  BriefingPayload,
  CalendarEvent,
  EnrichedMeeting,
  LearningState
} from '../shared/types';
import type { EventActionState } from './store';
import { normalizeSeriesKey, scoreImportance, scoreMissRisk } from './learning';

export interface SchedulerEvaluation {
  meetings: EnrichedMeeting[];
  miniBarMeeting: EnrichedMeeting | null;
  alertToFire: AlertPayload | null;
  missedToRecord: EnrichedMeeting[];
  briefingToTrigger: BriefingPayload | null;
  nextHeadsUpIds: string[];
  nextTakeoverIds: string[];
}

export function enrichEvents(
  events: CalendarEvent[],
  activity: ActivityContext,
  learning: LearningState,
  settings: AppSettings,
  eventActions: Record<string, EventActionState>,
  nowMs: number,
  userEmails?: string[]
): EnrichedMeeting[] {
  const emailList = userEmails && userEmails.length > 0 ? userEmails : [settings.userEmail];
  return events
    .map((ev) => {
      const startMs = Date.parse(ev.startIso);
      const endMs = Date.parse(ev.endIso);
      const actionState = eventActions[ev.id] ?? { snoozeCount: 0 };
      const seriesKey = normalizeSeriesKey(ev);
      const importance = scoreImportance(ev, emailList, learning);
      const missRisk = scoreMissRisk(
        ev,
        events,
        activity,
        learning,
        settings,
        actionState.snoozeCount,
        importance.score,
        nowMs
      );

      let status: 'upcoming' | 'live' | 'ended' = 'upcoming';
      if (nowMs >= endMs) status = 'ended';
      else if (nowMs >= startMs) status = 'live';

      return {
        ...ev,
        importance,
        missRisk,
        seriesKey,
        status,
        userAction: actionState.action,
        snoozedUntil: actionState.snoozedUntil,
        snoozeCount: actionState.snoozeCount
      };
    })
    .sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
}

function formatTimeShort(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function computeNextFreeWindowLabel(meetings: EnrichedMeeting[], nowMs: number): string {
  const dayEnd = new Date(nowMs);
  dayEnd.setHours(18, 0, 0, 0);
  const endLimitMs = Math.max(nowMs + 60 * 60_000, dayEnd.getTime());

  const active = meetings
    .filter(
      (m) =>
        !m.isAllDay &&
        m.userResponseStatus !== 'declined' &&
        m.userAction !== 'skipped' &&
        m.importance.pinned !== 'muted'
    )
    .map((m) => ({ start: Date.parse(m.startIso), end: Date.parse(m.endIso) }))
    .filter((m) => m.end > nowMs && m.start < endLimitMs)
    .sort((a, b) => a.start - b.start);

  let cursor = nowMs;
  for (const block of active) {
    if (block.start - cursor >= 25 * 60_000) {
      const mins = Math.round((block.start - cursor) / 60_000);
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      const dur = hrs > 0 ? `${hrs}h ${rem}m` : `${rem}m`;
      return `${formatTimeShort(cursor)} - ${formatTimeShort(block.start)} (${dur})`;
    }
    cursor = Math.max(cursor, block.end);
  }

  if (endLimitMs - cursor >= 25 * 60_000) {
    const mins = Math.round((endLimitMs - cursor) / 60_000);
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    const dur = hrs > 0 ? `${hrs}h ${rem}m` : `${rem}m`;
    return `${formatTimeShort(cursor)} - ${formatTimeShort(endLimitMs)} (${dur})`;
  }

  return 'Packed until end of day';
}

export function buildBriefingPayload(
  period: 'morning' | 'afternoon',
  meetings: EnrichedMeeting[],
  nowMs: number
): BriefingPayload {
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(nowMs);
  endOfDay.setHours(23, 59, 59, 999);

  const todays = meetings.filter((m) => {
    const startMs = Date.parse(m.startIso);
    const endMs = Date.parse(m.endIso);
    return (
      !m.isAllDay &&
      m.userResponseStatus !== 'declined' &&
      startMs <= endOfDay.getTime() &&
      endMs >= nowMs - 15 * 60_000 &&
      startMs >= startOfDay.getTime()
    );
  });

  const sortedByRelevance = [...todays].sort((a, b) => {
    const startDiff = Date.parse(a.startIso) - Date.parse(b.startIso);
    return startDiff;
  });

  const highImportance = todays.filter(
    (m) => m.importance.pinned !== 'muted' && m.importance.score >= 60
  ).length;
  const highRisk = todays.filter(
    (m) => m.importance.pinned !== 'muted' && m.missRisk.score >= 65
  ).length;

  return {
    period,
    generatedAt: nowMs,
    meetings: sortedByRelevance,
    stats: {
      total: todays.length,
      highImportance,
      highRisk,
      nextFreeWindowLabel: computeNextFreeWindowLabel(todays, nowMs)
    }
  };
}

function parseHmToMinutes(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getLocalDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function evaluateSchedulerTick(params: {
  events: CalendarEvent[];
  activity: ActivityContext;
  learning: LearningState;
  settings: AppSettings;
  eventActions: Record<string, EventActionState>;
  lastBriefingDateKeys: { morning?: string; afternoon?: string };
  activeAlert: AlertPayload | null;
  nowMs: number;
  userEmails?: string[];
}): SchedulerEvaluation {
  const {
    events,
    activity,
    learning,
    settings,
    eventActions,
    lastBriefingDateKeys,
    activeAlert,
    nowMs,
    userEmails
  } = params;

  const meetings = enrichEvents(
    events,
    activity,
    learning,
    settings,
    eventActions,
    nowMs,
    userEmails
  );
  const alertsPaused = Boolean(settings.pausedUntil && settings.pausedUntil > nowMs);

  // Mini-bar: nearest non-declined, non-skipped, non-joined meeting within miniBarWindowMinutes or <5m into call
  let miniBarMeeting: EnrichedMeeting | null = null;
  if (settings.showMiniBar) {
    miniBarMeeting =
      meetings.find((m) => {
        if (m.isAllDay || m.userResponseStatus === 'declined') return false;
        if (m.importance.pinned === 'muted') return false;
        if (m.userAction === 'joined' || m.userAction === 'already-in' || m.userAction === 'skipped') {
          return false;
        }
        const minsUntil = (Date.parse(m.startIso) - nowMs) / 60_000;
        return minsUntil <= settings.miniBarWindowMinutes && minsUntil >= -5;
      }) ?? null;
  }

  let alertToFire: AlertPayload | null = null;
  const nextHeadsUpIds: string[] = [];
  const nextTakeoverIds: string[] = [];
  const missedToRecord: EnrichedMeeting[] = [];

  for (const m of meetings) {
    if (m.isAllDay || m.userResponseStatus === 'declined') continue;
    if (m.importance.pinned === 'muted') continue;
    const actionState = eventActions[m.id] ?? { snoozeCount: 0 };

    // Auto-record missed meetings 5 min past start
    const minsUntil = (Date.parse(m.startIso) - nowMs) / 60_000;
    if (
      minsUntil <= -5 &&
      !actionState.action &&
      !actionState.missedRecorded &&
      m.importance.score >= 30
    ) {
      missedToRecord.push(m);
    }

    if (alertsPaused) continue;
    if (m.userAction === 'joined' || m.userAction === 'already-in' || m.userAction === 'skipped') {
      continue;
    }
    if (m.snoozedUntil && m.snoozedUntil > nowMs) continue;

    // Skip alerting if a takeover is already showing, or preempt an active heads-up when another meeting hits takeover
    const sameEventActive = activeAlert && !activeAlert.isTest && activeAlert.meeting.id === m.id;
    const anotherEventActive = activeAlert && !activeAlert.isTest && activeAlert.meeting.id !== m.id;
    if (anotherEventActive && activeAlert.stage === 'takeover') continue;

    const effHeadsUp = m.missRisk.effectiveHeadsUpMin;
    const effTakeover = m.missRisk.effectiveTakeoverMin;
    const minWindowMin =
      actionState.snoozeCount > 0 && nowMs < Date.parse(m.endIso) ? -10 : -3;

    // Determine if takeover should be deferred while user is actively in another call
    const deferForActiveCall =
      settings.activitySensingEnabled &&
      nowMs - activity.updatedAt <= 60_000 &&
      activity.category === 'active-call' &&
      minsUntil > 0.5;

    const allowTakeover =
      (m.importance.tier !== 'low' || m.importance.pinned === 'vip') && !deferForActiveCall;

    // Stage 2: Takeover
    if (
      minsUntil <= effTakeover &&
      minsUntil >= minWindowMin &&
      !actionState.takeoverFired &&
      allowTakeover
    ) {
      if (!sameEventActive || activeAlert.stage === 'heads-up') {
        alertToFire = {
          meeting: m,
          stage: 'takeover',
          triggeredAt: nowMs
        };
        nextTakeoverIds.push(m.id);
        break;
      }
    }

    // Stage 1: Heads-up
    if (
      minsUntil <= effHeadsUp &&
      minsUntil > minWindowMin &&
      !actionState.headsUpFired &&
      m.importance.score >= 15 &&
      !sameEventActive &&
      !anotherEventActive
    ) {
      alertToFire = {
        meeting: m,
        stage: 'heads-up',
        triggeredAt: nowMs
      };
      nextHeadsUpIds.push(m.id);
      break;
    }
  }

  // Twice-daily briefing trigger check
  let briefingToTrigger: BriefingPayload | null = null;
  if (!alertsPaused) {
    const dateKey = getLocalDateKey(nowMs);
    const d = new Date(nowMs);
    const nowMinutes = d.getHours() * 60 + d.getMinutes();

    if (settings.morningBriefingEnabled && lastBriefingDateKeys.morning !== dateKey) {
      const targetMin = parseHmToMinutes(settings.morningBriefingTime);
      if (targetMin !== null && nowMinutes >= targetMin && nowMinutes <= targetMin + 45) {
        briefingToTrigger = buildBriefingPayload('morning', meetings, nowMs);
      }
    }

    if (
      !briefingToTrigger &&
      settings.afternoonBriefingEnabled &&
      lastBriefingDateKeys.afternoon !== dateKey
    ) {
      const targetMin = parseHmToMinutes(settings.afternoonBriefingTime);
      if (targetMin !== null && nowMinutes >= targetMin && nowMinutes <= targetMin + 45) {
        briefingToTrigger = buildBriefingPayload('afternoon', meetings, nowMs);
      }
    }
  }

  return {
    meetings,
    miniBarMeeting,
    alertToFire,
    missedToRecord,
    briefingToTrigger,
    nextHeadsUpIds,
    nextTakeoverIds
  };
}
