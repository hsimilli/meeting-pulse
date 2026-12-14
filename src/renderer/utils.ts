import { EnrichedMeeting, MeetingProvider } from '../shared/types';

export function formatCountdown(startIso: string, nowMs: number): {
  label: string;
  mmss: string;
  isLate: boolean;
  secondsUntil: number;
} {
  const diffSec = Math.round((Date.parse(startIso) - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;

  const mmss =
    hrs > 0
      ? `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  if (diffSec > 60) {
    const label = hrs > 0 ? `in ${hrs}h ${mins}m` : `in ${mins}m ${secs}s`;
    return { label, mmss, isLate: false, secondsUntil: diffSec };
  }
  if (diffSec > 0) {
    return { label: `in ${diffSec}s`, mmss, isLate: false, secondsUntil: diffSec };
  }
  if (diffSec === 0) {
    return { label: 'Starting now', mmss: '00:00', isLate: true, secondsUntil: 0 };
  }
  const lateMin = Math.floor(abs / 60);
  const lateSec = abs % 60;
  return {
    label: lateMin > 0 ? `${lateMin}m ${lateSec}s late` : `${lateSec}s ago`,
    mmss: `+${mmss}`,
    isLate: true,
    secondsUntil: diffSec
  };
}

export function formatTimeRange(startIso: string, endIso: string): string {
  const opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
  return `${new Date(startIso).toLocaleTimeString([], opts)} - ${new Date(endIso).toLocaleTimeString([], opts)}`;
}

export function formatProviderName(provider?: MeetingProvider): string {
  switch (provider) {
    case 'google-meet':
      return 'Google Meet';
    case 'zoom':
      return 'Zoom';
    case 'teams':
      return 'Microsoft Teams';
    case 'webex':
      return 'Webex';
    default:
      return 'Video Call';
  }
}

export function isToday(iso: string, nowMs: number): boolean {
  const d = new Date(iso);
  const n = new Date(nowMs);
  return (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  );
}

export function getNextActionableMeeting(meetings: EnrichedMeeting[]): EnrichedMeeting | null {
  return (
    meetings.find(
      (m) =>
        !m.isAllDay &&
        m.userResponseStatus !== 'declined' &&
        m.importance.pinned !== 'muted' &&
        m.userAction !== 'joined' &&
        m.userAction !== 'already-in' &&
        m.userAction !== 'skipped' &&
        m.status !== 'ended'
    ) ?? null
  );
}
