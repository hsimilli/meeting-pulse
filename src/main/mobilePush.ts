import {
  ActivityContext,
  BriefingPayload,
  EnrichedMeeting,
  MobilePushSettings
} from '../shared/types';
import { sanitizeExternalUrl } from '../shared/urlSafety';

export const DEFAULT_MOBILE_APP_URL = 'https://hsimilli.github.io/meeting-pulse/';

export function shouldSendMobilePush(
  settings: MobilePushSettings,
  stage: 'heads-up' | 'takeover',
  meeting: EnrichedMeeting,
  activity: ActivityContext
): boolean {
  if (!settings.enabled || !settings.topic.trim()) {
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

function normalizeBaseUrl(serverUrl: string): string {
  const safe = sanitizeExternalUrl(serverUrl);
  if (!safe) return 'https://ntfy.sh';
  return safe.replace(/\/+$/, '') || 'https://ntfy.sh';
}

export function buildNtfyAlertRequest(
  settings: MobilePushSettings,
  stage: 'heads-up' | 'takeover',
  meeting: EnrichedMeeting,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL,
  nowMs = Date.now()
): {
  url: string;
  headers: Record<string, string>;
  body: string;
} {
  const baseUrl = normalizeBaseUrl(settings.serverUrl);
  const topic = encodeURIComponent(settings.topic.trim());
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

  const actions: string[] = [];
  if (!isPrivate && safeMeetingUrl) {
    actions.push(`view, Join Meeting, ${safeMeetingUrl}, clear=true`);
  }
  actions.push(`view, Open Mobile App, ${safeMobileUrl}`);

  const headers: Record<string, string> = {
    Title: title.slice(0, 120),
    Priority: stage === 'takeover' ? '5' : '4',
    Tags: stage === 'takeover' ? 'rotating_light,calendar' : 'alarm_clock,calendar',
    Click: (!isPrivate && safeMeetingUrl) || safeMobileUrl,
    Actions: actions.join('; ')
  };

  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }

  return {
    url: `${baseUrl}/${topic}`,
    headers,
    body: bodyLines.join('\n')
  };
}

async function postToNtfy(
  url: string,
  headers: Record<string, string>,
  body: string
): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return { ok: false, error: `Push failed (${resp.status}): ${text || resp.statusText}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendMobileAlertPush(
  settings: MobilePushSettings,
  stage: 'heads-up' | 'takeover',
  meeting: EnrichedMeeting,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL
): Promise<{ ok: boolean; error?: string }> {
  if (!settings.enabled || !settings.topic.trim()) {
    return { ok: false, error: 'Mobile push alerts are disabled or missing topic.' };
  }
  const req = buildNtfyAlertRequest(settings, stage, meeting, mobileAppUrl);
  return postToNtfy(req.url, req.headers, req.body);
}

export async function sendMobileBriefingPush(
  settings: MobilePushSettings,
  briefing: BriefingPayload,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL
): Promise<{ ok: boolean; error?: string }> {
  if (!settings.enabled || !settings.sendBriefings || !settings.topic.trim()) {
    return { ok: false, error: 'Briefing push skipped.' };
  }
  const baseUrl = normalizeBaseUrl(settings.serverUrl);
  const topic = encodeURIComponent(settings.topic.trim());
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

  const headers: Record<string, string> = {
    Title: `MeetingPulse ${label}`,
    Priority: '3',
    Tags: 'calendar,spiral_notepad',
    Click: safeMobileUrl,
    Actions: `view, Open Mobile App, ${safeMobileUrl}`
  };
  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }

  return postToNtfy(`${baseUrl}/${topic}`, headers, body);
}

export async function sendTestMobilePush(
  settings: MobilePushSettings,
  mobileAppUrl = DEFAULT_MOBILE_APP_URL
): Promise<{ ok: boolean; error?: string }> {
  if (!settings.topic.trim()) {
    return { ok: false, error: 'Topic is required.' };
  }
  const baseUrl = normalizeBaseUrl(settings.serverUrl);
  const topic = encodeURIComponent(settings.topic.trim());
  const safeMobileUrl = sanitizeExternalUrl(mobileAppUrl) ?? DEFAULT_MOBILE_APP_URL;
  const headers: Record<string, string> = {
    Title: 'MeetingPulse Test Alert',
    Priority: '4',
    Tags: 'bell,calendar',
    Click: safeMobileUrl,
    Actions: `view, Open Mobile App, ${safeMobileUrl}`
  };
  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }
  return postToNtfy(
    `${baseUrl}/${topic}`,
    headers,
    'Your phone is paired! MeetingPulse will ping here when a meeting is starting or you are away from your laptop.'
  );
}
