export interface CloudUpcomingMeeting {
  eventId: string;
  title: string;
  startMs: number;
  endMs: number;
  meetingUrl?: string | null;
  calendarName?: string | null;
  importanceScore: number;
  importanceTier: 'vip' | 'high' | 'normal' | 'low';
  missRiskLevel: 'high' | 'medium' | 'low';
  muted: boolean;
}

export interface CloudEventAction {
  action?: 'joined' | 'already-in' | 'skipped';
  snoozedUntil?: number;
  snoozeCount: number;
  updatedAt: number;
}

export function selectUpcomingActionableMeetings(
  meetings: CloudUpcomingMeeting[],
  actions: Record<string, CloudEventAction>,
  nowMs = Date.now()
): CloudUpcomingMeeting[] {
  return meetings
    .filter((m) => {
      if (m.muted) return false;
      if (!Number.isFinite(m.startMs) || !Number.isFinite(m.endMs)) return false;
      if (m.endMs <= nowMs) return false;
      const act = actions[m.eventId];
      if (act?.action === 'joined' || act?.action === 'already-in' || act?.action === 'skipped') {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.startMs - b.startMs);
}

export function formatShortCountdown(
  startMs: number,
  nowMs: number
): { label: string; isLive: boolean } {
  const diffSec = Math.round((startMs - nowMs) / 1000);
  if (diffSec <= 0) {
    const minsAgo = Math.floor(Math.abs(diffSec) / 60);
    return {
      label: minsAgo <= 0 ? 'LIVE NOW' : `LIVE · ${minsAgo}m in`,
      isLive: true
    };
  }
  if (diffSec < 60) {
    return { label: `Starts in ${diffSec}s`, isLive: false };
  }
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) {
    return { label: `Starts in ${mins}m`, isLive: false };
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return {
    label: remMins > 0 ? `Starts in ${hours}h ${remMins}m` : `Starts in ${hours}h`,
    isLive: false
  };
}

export function formatShortTimeRange(startMs: number, endMs: number): string {
  const opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
  return `${new Date(startMs).toLocaleTimeString([], opts)} – ${new Date(endMs).toLocaleTimeString([], opts)}`;
}
