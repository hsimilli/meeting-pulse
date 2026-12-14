import { sanitizeExternalUrl } from '../shared/urlSafety';

export type MobileNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export interface MobileRemoteUpdateCheck {
  updateAvailable: boolean;
  remoteVersion?: string;
  remoteBuildId?: string;
  error?: string;
}

export function isNewerRemoteBuild(currentBuildId: string, remoteBuildId?: string): boolean {
  if (!remoteBuildId || !remoteBuildId.trim()) return false;
  return remoteBuildId.trim() !== currentBuildId.trim();
}

export function getNotificationPermissionState(): MobileNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestMobileNotificationPermission(): Promise<MobileNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showMobileSystemNotification(params: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  urgent?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const perm = getNotificationPermissionState();
  if (perm !== 'granted') {
    return {
      ok: false,
      error:
        perm === 'unsupported'
          ? 'Notifications are not supported in this browser (on iOS, install to Home Screen first).'
          : 'Notification permission is not granted yet.'
    };
  }

  const options: NotificationOptions & { vibrate?: number[] } = {
    body: params.body,
    icon: './icon-192.png?v=2',
    badge: './icon-192.png?v=2',
    tag: params.tag || 'meetingpulse-alert',
    requireInteraction: Boolean(params.urgent),
    vibrate: params.urgent ? [250, 100, 250, 100, 350] : [180, 80, 180],
    data: { url: params.url || './' }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(params.title, options);
        return { ok: true };
      }
    }
    const n = new Notification(params.title, options);
    n.onclick = () => {
      window.focus();
      const safeUrl = sanitizeExternalUrl(params.url);
      if (safeUrl) {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
      }
    };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendMobileNtfyNotification(params: {
  serverUrl: string;
  topic: string;
  title: string;
  body: string;
  url?: string;
  urgent?: boolean;
  privacyMode?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const topic = params.topic.trim();
  if (!topic) return { ok: false, error: 'ntfy topic is empty.' };

  const base =
    sanitizeExternalUrl(params.serverUrl)?.replace(/\/+$/, '') || 'https://ntfy.sh';
  const endpoint = `${base}/${encodeURIComponent(topic)}`;
  const mobileUrl = `${window.location.origin}${window.location.pathname}`;
  const safeJoinUrl = sanitizeExternalUrl(params.url);
  const isPrivate = Boolean(params.privacyMode);

  const effectiveTitle = isPrivate
    ? params.urgent
      ? 'STARTING NOW: Upcoming meeting'
      : 'Starting soon: Upcoming meeting'
    : params.title;
  const effectiveBody = isPrivate
    ? 'Privacy mode enabled: open MeetingPulse for meeting details and join link.'
    : params.body;
  const clickUrl = (!isPrivate && safeJoinUrl) || mobileUrl;

  const actions: string[] = [];
  if (!isPrivate && safeJoinUrl) {
    actions.push(`view, Join Meeting, ${safeJoinUrl}, clear=true`);
  }
  actions.push(`view, Open MeetingPulse, ${mobileUrl}`);

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Title: effectiveTitle.slice(0, 120),
        Priority: params.urgent ? '5' : '4',
        Tags: params.urgent ? 'rotating_light,calendar' : 'alarm_clock,calendar',
        Click: clickUrl,
        Actions: actions.join('; ')
      },
      body: effectiveBody
    });
    if (!resp.ok) {
      return { ok: false, error: `ntfy returned ${resp.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function checkForMobileRemoteUpdate(
  currentBuildId: string
): Promise<MobileRemoteUpdateCheck> {
  try {
    const resp = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) {
      return { updateAvailable: false, error: `Version check returned ${resp.status}` };
    }
    const json = (await resp.json()) as { version?: string; buildId?: string };
    const available = isNewerRemoteBuild(currentBuildId, json.buildId);
    return {
      updateAvailable: available,
      remoteVersion: json.version,
      remoteBuildId: json.buildId
    };
  } catch (err) {
    return {
      updateAvailable: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function applyMobileRemoteUpdate(): Promise<void> {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => undefined);
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    }
  } finally {
    window.location.reload();
  }
}
