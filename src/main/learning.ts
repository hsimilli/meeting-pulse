import {
  ActivityContext,
  AppSettings,
  AttendeeLearningStats,
  CalendarEvent,
  ImportanceResult,
  ImportanceTier,
  JoinHistoryEntry,
  LearningState,
  MeetingUserAction,
  MissRiskResult,
  RiskLevel,
  SeriesLearningStats,
  TimeSlotBucket
} from '../shared/types';

export function normalizeSeriesKey(event: CalendarEvent): string {
  if (event.recurringEventId) {
    return `rec:${event.recurringEventId}`;
  }
  const normalized = event.title
    .toLowerCase()
    .replace(/\b\d{1,4}[-/]\d{1,2}([-/]\d{1,4})?\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `title:${normalized || event.id}`;
}

export function getTimeSlotBucket(date: Date): TimeSlotBucket {
  const hour = date.getHours();
  if (hour < 10) return 'early-morning';
  if (hour < 12) return 'late-morning';
  if (hour < 15) return 'early-afternoon';
  return 'late-afternoon';
}

export function formatBucketLabel(bucket: TimeSlotBucket): string {
  switch (bucket) {
    case 'early-morning':
      return 'early morning (<10:00)';
    case 'late-morning':
      return 'late morning (10:00-12:00)';
    case 'early-afternoon':
      return 'early afternoon (12:00-15:00)';
    case 'late-afternoon':
      return 'late afternoon (15:00+)';
  }
}

function getEmailDomain(email?: string): string | null {
  if (!email) return null;
  const idx = email.lastIndexOf('@');
  if (idx === -1) return null;
  return email.slice(idx + 1).toLowerCase();
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function isResourceEmail(email: string): boolean {
  const lower = email.toLowerCase();
  return (
    lower.includes('resource.calendar.google.com') ||
    lower.includes('group.calendar.google.com')
  );
}

const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'yahoo.com'
]);

export function scoreImportance(
  event: CalendarEvent,
  userEmailOrEmails: string | string[],
  learning: LearningState
): ImportanceResult {
  const allUserEmails = (
    Array.isArray(userEmailOrEmails) ? userEmailOrEmails : [userEmailOrEmails]
  )
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const activeEmail = (event.accountEmail || allUserEmails[0] || '').toLowerCase();
  const userEmailSet = new Set(allUserEmails);

  const seriesKey = normalizeSeriesKey(event);
  const seriesStats = learning.series[seriesKey];
  const nonResourceAttendees = event.attendees.filter((a) => !isResourceEmail(a.email));

  // Explicit user pins (resolved before early returns so Mute/VIP works on all events)
  let explicitPin: 'vip' | 'muted' | null = seriesStats?.pin ?? null;
  if (!explicitPin) {
    for (const att of nonResourceAttendees) {
      if (att.self) continue;
      const attPin = learning.attendees[att.email.toLowerCase()]?.pin;
      if (attPin === 'vip') {
        explicitPin = 'vip';
        break;
      }
      if (attPin === 'muted') {
        explicitPin = 'muted';
      }
    }
  }

  if (event.userResponseStatus === 'declined') {
    return { score: 0, tier: 'low', reasons: ['Declined RSVP'], pinned: explicitPin };
  }
  if (explicitPin === 'muted') {
    return { score: 0, tier: 'low', reasons: ['Muted by you'], pinned: 'muted' };
  }
  if (event.isAllDay && explicitPin !== 'vip') {
    return { score: 5, tier: 'low', reasons: ['All-day calendar block'], pinned: explicitPin };
  }
  if (event.transparency === 'transparent' && explicitPin !== 'vip') {
    return {
      score: 10,
      tier: 'low',
      reasons: ['Marked as Free / transparent'],
      pinned: explicitPin
    };
  }

  let score = 40;
  const reasons: string[] = [];

  if (explicitPin === 'vip') {
    score += 35;
    reasons.push('Pinned as VIP');
  }

  // Group size
  const count = nonResourceAttendees.length;
  if (count === 2) {
    score += 24;
    reasons.push('1:1 meeting');
  } else if (count >= 3 && count <= 6) {
    score += 14;
    reasons.push(`Small group (${count})`);
  } else if (count > 15) {
    score -= 8;
    reasons.push(`Large meeting (${count})`);
  }

  // External attendees (corporate domain check, ignoring user's own other connected emails and consumer domains)
  const userDomain = getEmailDomain(activeEmail);
  if (userDomain && !CONSUMER_EMAIL_DOMAINS.has(userDomain)) {
    const hasExternal = nonResourceAttendees.some((a) => {
      if (a.self) return false;
      const lowerEmail = a.email.toLowerCase();
      if (userEmailSet.has(lowerEmail)) return false;
      const d = getEmailDomain(lowerEmail);
      return d !== null && d !== userDomain;
    });
    if (hasExternal) {
      score += 18;
      reasons.push('External participants');
    }
  }

  // Organizer check against any connected user email
  const isOrganizer =
    (event.organizerEmail && userEmailSet.has(event.organizerEmail.toLowerCase())) ||
    nonResourceAttendees.some((a) => a.self && a.organizer);
  if (isOrganizer) {
    score += 14;
    reasons.push('You are the organizer');
  }

  // Video link presence
  if (event.meetingLink) {
    score += 8;
    reasons.push('Video call link');
  }

  // RSVP status
  if (event.userResponseStatus === 'accepted') {
    score += 6;
  } else if (event.userResponseStatus === 'tentative') {
    score -= 10;
    reasons.push('Tentative RSVP');
  }

  // Title keyword signals
  const titleLower = event.title.toLowerCase();
  if (/\b(vip|urgent|escalation|client|customer|interview|1:1|1-1|review|demo|standup|launch)\b/i.test(titleLower)) {
    score += 10;
    reasons.push('High-signal title');
  }
  if (/\b(optional|fyi|hold|lunch|coffee|focus|blocked|buffer|townhall)\b/i.test(titleLower)) {
    score -= 18;
    reasons.push('Optional / informational');
  }

  // Learned series affinity
  if (seriesStats) {
    const total = seriesStats.joinedCount + seriesStats.skippedCount;
    if (total > 0) {
      const affinity = ((seriesStats.joinedCount - seriesStats.skippedCount) / (total + 2)) * 26;
      const delta = Math.round(affinity);
      if (delta >= 5) {
        score += delta;
        reasons.push('Usually joined');
      } else if (delta <= -5) {
        score += delta;
        reasons.push('Often skipped');
      }
    }
  }

  // Learned attendee affinity
  let attSum = 0;
  let attCount = 0;
  for (const att of nonResourceAttendees) {
    if (att.self) continue;
    const stats = learning.attendees[att.email.toLowerCase()];
    if (!stats) continue;
    const tot = stats.joinedCount + stats.skippedCount;
    if (tot > 0) {
      attSum += ((stats.joinedCount - stats.skippedCount) / (tot + 2)) * 14;
      attCount++;
    }
  }
  if (attCount > 0) {
    const avgDelta = clamp(attSum / attCount, -12, 12);
    if (Math.abs(avgDelta) >= 4) {
      score += avgDelta;
      reasons.push(avgDelta > 0 ? 'Key collaborators' : 'Low-attendance group');
    }
  }

  const finalScore = clamp(score, 0, 100);
  let tier: ImportanceTier = 'normal';
  if (finalScore >= 80) tier = 'vip';
  else if (finalScore >= 60) tier = 'high';
  else if (finalScore < 30) tier = 'low';

  return {
    score: finalScore,
    tier,
    reasons: reasons.slice(0, 4),
    pinned: explicitPin
  };
}

export function scoreMissRisk(
  event: CalendarEvent,
  allEvents: CalendarEvent[],
  activity: ActivityContext,
  learning: LearningState,
  settings: AppSettings,
  snoozeCount: number,
  importanceScore: number,
  nowMs: number
): MissRiskResult {
  const startMs = Date.parse(event.startIso);
  let score = 15;
  const reasons: string[] = [];

  // 1. Back-to-back check: another non-declined timed event ends near this start
  const hasBackToBack = allEvents.some((other) => {
    if (other.id === event.id || other.isAllDay || other.userResponseStatus === 'declined') {
      return false;
    }
    const otherEndMs = Date.parse(other.endIso);
    const gapMin = (startMs - otherEndMs) / 60_000;
    return gapMin >= -10 && gapMin <= 5;
  });

  if (hasBackToBack) {
    score += 26;
    reasons.push('Back-to-back with previous meeting');
  } else {
    // Long focus stretch check (no meeting ending within the last 90 min)
    const hadRecentMeeting = allEvents.some((other) => {
      if (other.id === event.id || other.isAllDay || other.userResponseStatus === 'declined') {
        return false;
      }
      const otherEndMs = Date.parse(other.endIso);
      const gapMin = (startMs - otherEndMs) / 60_000;
      return gapMin > 5 && gapMin <= 90;
    });
    if (!hadRecentMeeting) {
      score += 14;
      reasons.push('Long focus block before start');
    }
  }

  // 2. Unusual start minute (not :00 or :30)
  const startDate = new Date(startMs);
  const minute = startDate.getMinutes();
  if (minute !== 0 && minute !== 30) {
    score += 7;
    reasons.push('Off-hour start time');
  }

  // 3. Live local activity context (when fresh < 60s and meeting starts within 15 min)
  const minutesUntilStart = (startMs - nowMs) / 60_000;
  const activityAgeSec = (nowMs - activity.updatedAt) / 1000;
  if (settings.activitySensingEnabled && activityAgeSec <= 60 && minutesUntilStart <= 15 && minutesUntilStart >= -5) {
    if (activity.category === 'active-call') {
      const titleFirstWord = event.title.toLowerCase().split(/\s+/)[0] || '';
      const inThisCall =
        titleFirstWord.length >= 4 && activity.windowTitle.toLowerCase().includes(titleFirstWord);
      if (!inThisCall) {
        score += 28;
        reasons.push('Still in another call');
      }
    } else if (activity.category === 'deep-focus' && activity.idleSeconds < 25) {
      score += 22;
      reasons.push(`Deep focus in ${activity.processName || 'app'}`);
    } else if (activity.category === 'idle' || activity.idleSeconds >= 120) {
      score += 14;
      reasons.push('Away from keyboard');
    }
  }

  // 4. Learned time-of-day pattern
  const bucket = getTimeSlotBucket(startDate);
  const slotStats = learning.timeSlots[bucket];
  if (slotStats && slotStats.totalEvents >= 2) {
    const lateRatio = (slotStats.lateCount + slotStats.missedCount) / slotStats.totalEvents;
    const delta = Math.round(lateRatio * 24);
    score += delta;
    if (delta >= 8) {
      reasons.push(`Often late in ${formatBucketLabel(bucket)}`);
    }
  }

  // 5. Learned series lateness
  const seriesKey = normalizeSeriesKey(event);
  const seriesStats = learning.series[seriesKey];
  if (seriesStats && seriesStats.lateCount > 0) {
    const delta = Math.min(22, seriesStats.lateCount * 8);
    score += delta;
    reasons.push('Historically joined late');
  }

  // 6. Snooze penalty
  if (snoozeCount > 0) {
    score += snoozeCount * 15;
    reasons.push(`Snoozed ${snoozeCount}x`);
  }

  const finalScore = clamp(score, 0, 100);
  let level: RiskLevel = 'low';
  if (finalScore >= 65) level = 'high';
  else if (finalScore >= 40) level = 'medium';

  // Adaptive lead-time escalation
  let effectiveHeadsUpMin = settings.headsUpMinutes;
  let effectiveTakeoverMin = settings.takeoverMinutes;

  if (settings.adaptiveEscalation) {
    if (level === 'high' || (importanceScore >= 75 && level === 'medium')) {
      effectiveHeadsUpMin = settings.headsUpMinutes + 2;
      effectiveTakeoverMin = settings.takeoverMinutes + 1;
    }
    if (importanceScore >= 80 && level === 'high') {
      effectiveHeadsUpMin = settings.headsUpMinutes + 3;
    }
  }
  effectiveTakeoverMin =
    effectiveHeadsUpMin > 0 ? Math.min(effectiveTakeoverMin, effectiveHeadsUpMin - 1) : 0;

  return {
    score: finalScore,
    level,
    reasons: reasons.slice(0, 4),
    effectiveHeadsUpMin,
    effectiveTakeoverMin
  };
}

export function recordMeetingOutcome(
  learning: LearningState,
  event: CalendarEvent,
  action: MeetingUserAction | 'missed',
  importanceScore: number,
  missRiskScore: number,
  nowMs: number
): LearningState {
  const startMs = Date.parse(event.startIso);
  const offsetSeconds = Math.round((nowMs - startMs) / 1000);
  const clampedOffset = clamp(offsetSeconds, -300, 900);
  const isLate = action === 'missed' || offsetSeconds > 45;
  const bucket = getTimeSlotBucket(new Date(startMs));
  const seriesKey = normalizeSeriesKey(event);

  const nextTimeSlots = { ...learning.timeSlots };
  const prevSlot = nextTimeSlots[bucket] ?? {
    totalEvents: 0,
    lateCount: 0,
    missedCount: 0,
    emaLateSeconds: 0
  };

  const countForEma = prevSlot.totalEvents === 0;
  nextTimeSlots[bucket] = {
    totalEvents: prevSlot.totalEvents + 1,
    lateCount: prevSlot.lateCount + (action !== 'skipped' && isLate ? 1 : 0),
    missedCount: prevSlot.missedCount + (action === 'missed' ? 1 : 0),
    emaLateSeconds:
      action === 'skipped'
        ? prevSlot.emaLateSeconds
        : Math.round(
            countForEma
              ? clampedOffset
              : prevSlot.emaLateSeconds * 0.7 + clampedOffset * 0.3
          )
  };

  const nextSeries = { ...learning.series };
  const prevSeries: SeriesLearningStats = nextSeries[seriesKey] ?? {
    key: seriesKey,
    label: event.title,
    joinedCount: 0,
    skippedCount: 0,
    lateCount: 0,
    emaLateSeconds: 0,
    pin: null,
    lastUpdated: nowMs
  };

  const joinedInc = action === 'joined' || action === 'already-in' ? 1 : 0;
  const skippedInc = action === 'skipped' ? 1 : 0;
  const lateInc = action !== 'skipped' && isLate ? 1 : 0;

  nextSeries[seriesKey] = {
    ...prevSeries,
    label: event.title,
    joinedCount: prevSeries.joinedCount + joinedInc,
    skippedCount: prevSeries.skippedCount + skippedInc,
    lateCount: prevSeries.lateCount + lateInc,
    emaLateSeconds:
      action === 'skipped'
        ? prevSeries.emaLateSeconds
        : Math.round(
            prevSeries.joinedCount === 0
              ? clampedOffset
              : prevSeries.emaLateSeconds * 0.7 + clampedOffset * 0.3
          ),
    lastUpdated: nowMs
  };

  const nextAttendees = { ...learning.attendees };
  for (const att of event.attendees) {
    if (att.self || isResourceEmail(att.email)) continue;
    const key = att.email.toLowerCase();
    const prevAtt: AttendeeLearningStats = nextAttendees[key] ?? {
      email: key,
      displayName: att.displayName,
      joinedCount: 0,
      skippedCount: 0,
      pin: null
    };
    nextAttendees[key] = {
      ...prevAtt,
      displayName: att.displayName ?? prevAtt.displayName,
      joinedCount: prevAtt.joinedCount + joinedInc,
      skippedCount: prevAtt.skippedCount + skippedInc
    };
  }

  const entry: JoinHistoryEntry = {
    id: `${event.id}-${nowMs}`,
    eventId: event.id,
    seriesKey,
    title: event.title,
    scheduledStartIso: event.startIso,
    action,
    actionAtIso: new Date(nowMs).toISOString(),
    offsetSeconds,
    importanceScore,
    missRiskScore
  };

  const nextHistory = [entry, ...learning.history].slice(0, 200);

  return {
    timeSlots: nextTimeSlots,
    series: nextSeries,
    attendees: nextAttendees,
    history: nextHistory
  };
}

export function togglePin(
  learning: LearningState,
  kind: 'series' | 'attendee',
  key: string,
  label: string,
  pin: 'vip' | 'muted' | null
): LearningState {
  if (kind === 'series') {
    const prev = learning.series[key] ?? {
      key,
      label,
      joinedCount: 0,
      skippedCount: 0,
      lateCount: 0,
      emaLateSeconds: 0,
      pin: null,
      lastUpdated: Date.now()
    };
    return {
      ...learning,
      series: {
        ...learning.series,
        [key]: { ...prev, label: label || prev.label, pin, lastUpdated: Date.now() }
      }
    };
  }

  const normalizedKey = key.toLowerCase();
  const prevAtt = learning.attendees[normalizedKey] ?? {
    email: normalizedKey,
    displayName: label,
    joinedCount: 0,
    skippedCount: 0,
    pin: null
  };
  return {
    ...learning,
    attendees: {
      ...learning.attendees,
      [normalizedKey]: {
        ...prevAtt,
        displayName: label || prevAtt.displayName,
        pin
      }
    }
  };
}
