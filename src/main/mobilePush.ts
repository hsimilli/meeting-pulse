import { FIREBASE_HOSTING_URL } from '../shared/firebaseConfig';
import {
  ActivityContext,
  BriefingPayload,
  EnrichedMeeting,
  MobilePushSettings
} from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';

export const DEFAULT_MOBILE_APP_URL = FIREBASE_HOSTING_URL;

export interface FirebasePushRequestPayload {
  kind: 'test' | 'alert' | 'briefing';
  title: string;
  body: string;
  url: string;
  stage: 'heads-up' | 'takeover' | 'briefing' | 'test';
  privacyMode: boolean;
}

export function shouldSendMobilePush(
  settings: MobilePushSettings,
  stage: 'heads-up' | 'takeover',
  meeting: EnrichedMeeting,
  activity: ActivityContext
): boolean {
  if (!settings.enabled) {
    return false;
  }
  if (meeting.importance.pinned === 'muted') {
    return false;
  }

  switch (settings.mode) {
    case 'always':
      return true;
    case 'takeover-only':
      return stage === 'takeover';
    case 'away-or-high-risk':
    default:
      return (
        stage === 'takeover' ||
        activity.idleSeconds >= settings.awayThresholdSeconds ||
        meeting.missRisk.level === 'high' ||
        meeting.importance.tier === 'vip'
      );
  }
}

export function buildFirebaseAlertPayload(
  settings: MobilePushSettings,
  stage: 'heads-up' | 'takeover',
  meeting: EnrichedMeeting,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL,
  nowMs = Date.now()
): FirebasePushRequestPayload {
  const minsLeft = Math.max(0, Math.round((Date.parse(meeting.startIso) - nowMs) / 60_000));
  const safeMobileUrl = sanitizeExternalUrl(mobileAppUrl) ?? DEFAULT_MOBILE_APP_URL;
  const safeMeetingUrl = sanitizeExternalUrl(meeting.meetingLink?.url);
  const isPrivate = Boolean(settings.privacyMode);

  const displayLabel = isPrivate ? 'Upcoming meeting' : meeting.title;
  const title =
    stage === 'takeover'
      ? `STARTING NOW: ${displayLabel}`
      : minsLeft <= 1
        ? `Starting in 1m: ${displayLabel}`
        : `In ${minsLeft}m: ${displayLabel}`;

  const timeLabel = new Date(meeting.startIso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  });

  const bodyLines = isPrivate
    ? [
        `${timeLabel} · Importance ${meeting.importance.score} · Miss risk ${meeting.missRisk.level.toUpperCase()}`,
        'Privacy mode enabled: open MeetingPulse for details and join link.'
      ]
    : [
        `${timeLabel}${meeting.calendarName ? ` (${meeting.calendarName})` : ''} · Importance ${meeting.importance.score} · Miss risk ${meeting.missRisk.level.toUpperCase()}`
      ];

  if (!isPrivate) {
    const reasonSummary = [...meeting.importance.reasons, ...meeting.missRisk.reasons]
      .slice(0, 3)
      .join(' · ');
    if (reasonSummary) bodyLines.push(reasonSummary);
  }

  return {
    kind: 'alert',
    title: title.slice(0, 140),
    body: bodyLines.join('\n').slice(0, 580),
    url: (!isPrivate && safeMeetingUrl) || safeMobileUrl,
    stage,
    privacyMode: isPrivate
  };
}

export function buildFirebaseBriefingPayload(
  settings: MobilePushSettings,
  briefing: BriefingPayload,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL
): FirebasePushRequestPayload {
  const safeMobileUrl = sanitizeExternalUrl(mobileAppUrl) ?? DEFAULT_MOBILE_APP_URL;
  const label = briefing.period === 'morning' ? 'Morning Briefing' : 'Afternoon Check-In';
  const isPrivate = Boolean(settings.privacyMode);

  const topMeetings = isPrivate
    ? []
    : briefing.meetings
        .filter((m) => m.importance.pinned !== 'muted' && m.userAction !== 'skipped')
        .slice(0, 4)
        .map((m) => {
          const t = new Date(m.startIso).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit'
          });
          return `• ${t} ${m.title}`;
        });

  const body = isPrivate
    ? [
        `${briefing.stats.total} meetings (${briefing.stats.highImportance} high-priority, ${briefing.stats.highRisk} high-risk)`,
        'Privacy mode enabled: open MeetingPulse for agenda details.'
      ].join('\n')
    : [
        `${briefing.stats.total} meetings (${briefing.stats.highImportance} high-priority, ${briefing.stats.highRisk} high-risk)`,
        `Next focus: ${briefing.stats.nextFreeWindowLabel}`,
        ...topMeetings
      ].join('\n');

  return {
    kind: 'briefing',
    title: `MeetingPulse ${label}`.slice(0, 140),
    body: body.slice(0, 580),
    url: safeMobileUrl,
    stage: 'briefing',
    privacyMode: isPrivate
  };
}

export function buildFirebaseTestPayload(
  settings: MobilePushSettings,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL
): FirebasePushRequestPayload {
  const safeMobileUrl = sanitizeExternalUrl(mobileAppUrl) ?? DEFAULT_MOBILE_APP_URL;
  return {
    kind: 'test',
    title: 'MeetingPulse Test Alert',
    body: 'Firebase Cloud Messaging is paired! MeetingPulse will push here when a meeting is starting or you are away from your laptop.',
    url: safeMobileUrl,
    stage: 'test',
    privacyMode: Boolean(settings.privacyMode)
  };
}
