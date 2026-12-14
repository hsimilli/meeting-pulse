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
    badge: './badge-96.png?v=1',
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
