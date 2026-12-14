import { AppSettings, LearningState, MobilePushMode, MobileSyncPayload } from './types';
import { sanitizeExternalUrl } from './urlSafety';

const MAX_SYNC_TOKEN_LENGTH = 8192;
const VALID_PUSH_MODES: ReadonlySet<MobilePushMode> = new Set([
  'always',
  'away-or-high-risk',
  'takeover-only'
]);

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(token: string): string {
  const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(`${normalized}${pad}`);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Builds a strictly non-secret configuration payload for Desktop -> Mobile sync.
 * Intentionally excludes Google OAuth client secrets, access/refresh tokens, and ntfy auth tokens.
 */
export function buildMobileSyncPayload(
  settings: AppSettings,
  learning: LearningState
): MobileSyncPayload {
  const vipSeries = Object.values(learning.series)
    .filter((s) => s.pin === 'vip')
    .slice(0, 40)
    .map((s) => ({ key: s.key, label: s.label.slice(0, 120) }));

  const mutedSeries = Object.values(learning.series)
    .filter((s) => s.pin === 'muted')
    .slice(0, 40)
    .map((s) => ({ key: s.key, label: s.label.slice(0, 120) }));

  const vipAttendees = Object.values(learning.attendees)
    .filter((a) => a.pin === 'vip')
    .slice(0, 40)
    .map((a) => ({
      email: a.email.toLowerCase(),
      displayName: a.displayName ? a.displayName.slice(0, 80) : undefined
    }));

  return {
    v: 1,
    headsUpMinutes: Math.min(30, Math.max(1, Math.round(settings.headsUpMinutes || 3))),
    takeoverMinutes: Math.min(10, Math.max(0, Math.round(settings.takeoverMinutes ?? 1))),
    mobilePush: {
      enabled: Boolean(settings.mobilePush.enabled),
      serverUrl: sanitizeExternalUrl(settings.mobilePush.serverUrl)?.replace(/\/+$/, '') || 'https://ntfy.sh',
      topic: settings.mobilePush.topic.trim().slice(0, 128),
      authToken: '',
      mode: VALID_PUSH_MODES.has(settings.mobilePush.mode)
        ? settings.mobilePush.mode
        : 'away-or-high-risk',
      sendBriefings: Boolean(settings.mobilePush.sendBriefings),
      awayThresholdSeconds: Math.min(600, Math.max(10, Math.round(settings.mobilePush.awayThresholdSeconds || 45))),
      privacyMode: Boolean(settings.mobilePush.privacyMode)
    },
    vipSeries,
    mutedSeries,
    vipAttendees
  };
}

export function encodeMobileSyncPayload(payload: MobileSyncPayload): string {
  return utf8ToBase64Url(JSON.stringify(payload));
}

function extractSyncToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const syncMatch = trimmed.match(/(?:^|[#?&])sync=([A-Za-z0-9_-]+)/);
  if (syncMatch?.[1]) {
    return syncMatch[1];
  }
  if (/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function decodeMobileSyncPayload(raw: string): MobileSyncPayload | null {
  try {
    const token = extractSyncToken(raw);
    if (!token || token.length > MAX_SYNC_TOKEN_LENGTH) {
      return null;
    }
    const parsed = JSON.parse(base64UrlToUtf8(token)) as Partial<MobileSyncPayload>;
    if (!parsed || parsed.v !== 1 || !parsed.mobilePush) {
      return null;
    }

    const headsUpMinutes = Number(parsed.headsUpMinutes);
    const takeoverMinutes = Number(parsed.takeoverMinutes ?? 1);
    if (!Number.isFinite(headsUpMinutes) || !Number.isFinite(takeoverMinutes)) {
      return null;
    }

    const push = parsed.mobilePush;
    const safeServerUrl = sanitizeExternalUrl(push.serverUrl)?.replace(/\/+$/, '') || 'https://ntfy.sh';
    const topic = typeof push.topic === 'string' ? push.topic.trim().slice(0, 128) : '';
    const mode: MobilePushMode = VALID_PUSH_MODES.has(push.mode) ? push.mode : 'away-or-high-risk';
    const awayThreshold = Number(push.awayThresholdSeconds ?? 45);

    const normalizeSeriesList = (list: unknown): Array<{ key: string; label: string }> =>
      Array.isArray(list)
        ? list
            .filter(
              (item): item is { key: string; label?: string } =>
                Boolean(item && typeof item === 'object' && typeof (item as { key?: unknown }).key === 'string')
            )
            .slice(0, 60)
            .map((item) => ({
              key: item.key.slice(0, 200),
              label: typeof item.label === 'string' ? item.label.slice(0, 120) : item.key
            }))
        : [];

    const vipAttendees = Array.isArray(parsed.vipAttendees)
      ? parsed.vipAttendees
          .filter(
            (item): item is { email: string; displayName?: string } =>
              Boolean(item && typeof item === 'object' && typeof (item as { email?: unknown }).email === 'string')
          )
          .slice(0, 60)
          .map((item) => ({
            email: item.email.trim().toLowerCase().slice(0, 160),
            displayName: typeof item.displayName === 'string' ? item.displayName.slice(0, 80) : undefined
          }))
      : [];

    return {
      v: 1,
      headsUpMinutes: Math.min(30, Math.max(1, Math.round(headsUpMinutes))),
      takeoverMinutes: Math.min(10, Math.max(0, Math.round(takeoverMinutes))),
      mobilePush: {
        enabled: Boolean(push.enabled),
        serverUrl: safeServerUrl,
        topic,
        authToken: '',
        mode,
        sendBriefings: Boolean(push.sendBriefings),
        awayThresholdSeconds: Number.isFinite(awayThreshold)
          ? Math.min(600, Math.max(10, Math.round(awayThreshold)))
          : 45,
        privacyMode: Boolean(push.privacyMode)
      },
      vipSeries: normalizeSeriesList(parsed.vipSeries),
      mutedSeries: normalizeSeriesList(parsed.mutedSeries),
      vipAttendees
    };
  } catch {
    return null;
  }
}

export function buildMobileSyncUrl(baseMobileUrl: string, payload: MobileSyncPayload): string {
  const safeBase = (sanitizeExternalUrl(baseMobileUrl) ?? 'https://hsimilli.github.io/meeting-pulse/').split('#')[0];
  return `${safeBase}#sync=${encodeMobileSyncPayload(payload)}`;
}
