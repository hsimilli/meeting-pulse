export const MOBILE_APP_URL = 'https://meeting-pulse-app.web.app/';

export function sanitizePushUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export interface BuildPushMessageInput {
  tokens: string[];
  title: string;
  body: string;
  url?: string | null;
  tag?: string;
  urgent?: boolean;
  privacyMode?: boolean;
  defaultAppUrl?: string;
}

export function buildWebPushMulticastPayload(input: BuildPushMessageInput) {
  const safeDefaultUrl = sanitizePushUrl(input.defaultAppUrl) ?? MOBILE_APP_URL;
  const safeJoinUrl = sanitizePushUrl(input.url);
  const isPrivate = Boolean(input.privacyMode);

  const effectiveTitle = isPrivate
    ? input.urgent
      ? 'STARTING NOW: Upcoming meeting'
      : 'MeetingPulse Reminder'
    : String(input.title || 'MeetingPulse').slice(0, 140);

  const effectiveBody = isPrivate
    ? 'Privacy mode enabled: open MeetingPulse for meeting details and join link.'
    : String(input.body || '').slice(0, 480);

  const clickLink = (!isPrivate && safeJoinUrl) || safeDefaultUrl;

  return {
    tokens: input.tokens,
    data: {
      title: effectiveTitle,
      body: effectiveBody,
      url: clickLink,
      tag: String(input.tag || 'meetingpulse-alert').slice(0, 80),
      urgent: input.urgent ? '1' : '0'
    },
    webpush: {
      headers: {
        Urgency: input.urgent ? 'high' : 'normal',
        TTL: '180'
      },
      fcmOptions: {
        link: clickLink
      }
    }
  };
}
