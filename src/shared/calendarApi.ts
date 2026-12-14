import {
  Attendee,
  AttendeeResponseStatus,
  CalendarEvent,
  CalendarOption,
  MeetingLink,
  MeetingProvider
} from './types';
import { sanitizeExternalUrl } from './urlSafety';

export interface GoogleRawAttendee {
  email?: string;
  displayName?: string;
  responseStatus?: string;
  self?: boolean;
  organizer?: boolean;
  resource?: boolean;
}

export interface GoogleRawEvent {
  id: string;
  recurringEventId?: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  hangoutLink?: string;
  transparency?: 'opaque' | 'transparent';
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  organizer?: { email?: string; displayName?: string };
  attendees?: GoogleRawAttendee[];
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType?: string;
      uri?: string;
    }>;
  };
}

function classifyProvider(url: string): MeetingProvider {
  const lower = url.toLowerCase();
  if (lower.includes('meet.google.com')) return 'google-meet';
  if (lower.includes('zoom.us')) return 'zoom';
  if (lower.includes('teams.microsoft.com') || lower.includes('teams.live.com')) return 'teams';
  if (lower.includes('webex.com')) return 'webex';
  return 'other';
}

const VIDEO_URL_PATTERNS: RegExp[] = [
  /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[/?#][^\s<"']*)?/i,
  /https:\/\/(?:[a-z0-9-]+\.)?zoom\.us\/(?:j|my|w)\/[^\s<"']+/i,
  /https:\/\/teams\.(?:microsoft|live)\.com\/l\/meetup-join\/[^\s<"']+/i,
  /https:\/\/(?:[a-z0-9-]+\.)?webex\.com\/(?:meet|join)\/[^\s<"']+/i
];

export function extractMeetingLink(raw: GoogleRawEvent): MeetingLink | undefined {
  const safeHangout = sanitizeExternalUrl(raw.hangoutLink);
  if (safeHangout) {
    return {
      url: safeHangout,
      provider: classifyProvider(safeHangout)
    };
  }

  const videoEntry = raw.conferenceData?.entryPoints?.find(
    (ep) => ep.entryPointType === 'video' && sanitizeExternalUrl(ep.uri)
  );
  const safeVideoUri = sanitizeExternalUrl(videoEntry?.uri);
  if (safeVideoUri) {
    return {
      url: safeVideoUri,
      provider: classifyProvider(safeVideoUri)
    };
  }

  const haystack = `${raw.location ?? ''}\n${raw.description ?? ''}`;
  for (const regex of VIDEO_URL_PATTERNS) {
    const match = haystack.match(regex);
    const safeMatch = sanitizeExternalUrl(match?.[0]);
    if (safeMatch) {
      return {
        url: safeMatch,
        provider: classifyProvider(safeMatch)
      };
    }
  }

  return undefined;
}

function normalizeResponseStatus(status?: string): AttendeeResponseStatus | undefined {
  if (
    status === 'accepted' ||
    status === 'declined' ||
    status === 'tentative' ||
    status === 'needsAction'
  ) {
    return status;
  }
  return undefined;
}

export function parseGoogleEvent(
  raw: GoogleRawEvent,
  calendarId: string,
  calendarName?: string,
  accountEmail?: string,
  calendarColor?: string
): CalendarEvent | null {
  if (!raw.id || raw.status === 'cancelled') return null;

  const isAllDay = Boolean(raw.start?.date && !raw.start?.dateTime);
  const startIso = raw.start?.dateTime ?? (raw.start?.date ? `${raw.start.date}T00:00:00` : '');
  const endIso = raw.end?.dateTime ?? (raw.end?.date ? `${raw.end.date}T23:59:59` : '');
  if (!startIso || !endIso) return null;

  const attendees: Attendee[] = (raw.attendees ?? [])
    .filter((a) => Boolean(a.email))
    .map((a) => ({
      email: a.email!,
      displayName: a.displayName,
      responseStatus: normalizeResponseStatus(a.responseStatus),
      self: a.self,
      organizer: a.organizer,
      resource: a.resource
    }));

  const selfAttendee = attendees.find((a) => a.self);

  return {
    id: accountEmail ? `${accountEmail}::${calendarId}::${raw.id}` : raw.id,
    recurringEventId: raw.recurringEventId,
    iCalUID: raw.iCalUID,
    calendarId,
    calendarName,
    calendarColor,
    accountEmail,
    title: raw.summary?.trim() || '(No title)',
    description: raw.description,
    location: raw.location,
    startIso: new Date(startIso).toISOString(),
    endIso: new Date(endIso).toISOString(),
    isAllDay,
    transparency: raw.transparency ?? 'opaque',
    organizerEmail: raw.organizer?.email,
    organizerName: raw.organizer?.displayName,
    userResponseStatus: selfAttendee?.responseStatus ?? 'accepted',
    attendees,
    meetingLink: extractMeetingLink(raw),
    htmlLink: sanitizeExternalUrl(raw.htmlLink)
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function listGoogleCalendars(
  accessToken: string,
  accountEmail?: string
): Promise<CalendarOption[]> {
  const resp = await fetchWithTimeout('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok) {
    throw new Error(`Failed to list calendars (${resp.status})`);
  }
  const data = (await resp.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      primary?: boolean;
      backgroundColor?: string;
    }>;
  };

  return (data.items ?? []).map((item) => ({
    id: item.id,
    summary: item.summary ?? item.id,
    primary: item.primary,
    backgroundColor: item.backgroundColor,
    accountEmail
  }));
}

export async function fetchGoogleEvents(
  accessToken: string,
  calendars: CalendarOption[],
  selectedCalendarIds: string[],
  timeMinIso: string,
  timeMaxIso: string,
  accountEmail?: string
): Promise<CalendarEvent[]> {
  if (selectedCalendarIds.length === 0) {
    return [];
  }
  const calById = new Map(calendars.map((c) => [c.id, c]));

  const settled = await Promise.allSettled(
    selectedCalendarIds.map(async (calId) => {
      const calMeta = calById.get(calId);
      const calName = calMeta?.summary ?? calId;
      const calEvents: CalendarEvent[] = [];
      let pageToken: string | undefined;

      for (let page = 0; page < 3; page += 1) {
        const url = new URL(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`
        );
        url.searchParams.set('singleEvents', 'true');
        url.searchParams.set('orderBy', 'startTime');
        url.searchParams.set('maxResults', '100');
        url.searchParams.set('timeMin', timeMinIso);
        url.searchParams.set('timeMax', timeMaxIso);
        if (pageToken) {
          url.searchParams.set('pageToken', pageToken);
        }

        const resp = await fetchWithTimeout(url.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (!resp.ok) {
          const err = new Error(`Calendar fetch error (${resp.status}) for ${calId}`) as Error & {
            status?: number;
          };
          err.status = resp.status;
          throw err;
        }
        const data = (await resp.json()) as {
          items?: GoogleRawEvent[];
          nextPageToken?: string;
        };
        for (const item of data.items ?? []) {
          const parsed = parseGoogleEvent(
            item,
            calId,
            calName,
            accountEmail,
            calMeta?.backgroundColor
          );
          if (parsed) calEvents.push(parsed);
        }
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }

      return calEvents;
    })
  );

  // If any calendar returns 401 Unauthorized, bubble immediately so token refresh can retry
  for (const res of settled) {
    if (res.status === 'rejected') {
      const status = (res.reason as { status?: number } | undefined)?.status;
      if (status === 401 || (res.reason instanceof Error && /\b401\b/.test(res.reason.message))) {
        throw res.reason;
      }
    }
  }

  const fulfilledLists = settled
    .filter((res): res is PromiseFulfilledResult<CalendarEvent[]> => res.status === 'fulfilled')
    .map((res) => res.value);

  if (fulfilledLists.length === 0) {
    const firstErr = settled.find(
      (res): res is PromiseRejectedResult => res.status === 'rejected'
    );
    throw firstErr?.reason instanceof Error
      ? firstErr.reason
      : new Error(String(firstErr?.reason ?? 'Failed to fetch Google calendars'));
  }

  return mergeMultiAccountEvents(fulfilledLists);
}

function candidateQualityScore(ev: CalendarEvent): number {
  let score = 0;
  if (ev.userResponseStatus === 'accepted') score += 10;
  else if (ev.userResponseStatus === 'tentative') score += 4;
  else if (ev.userResponseStatus === 'needsAction') score += 2;
  if (ev.meetingLink) score += 5;
  if (ev.attendees.length > 0) score += 1;
  return score;
}

export function mergeMultiAccountEvents(eventLists: CalendarEvent[][]): CalendarEvent[] {
  const dedup = new Map<string, CalendarEvent>();
  for (const list of eventLists) {
    for (const ev of list) {
      const key = ev.iCalUID ? `${ev.iCalUID}::${ev.startIso}` : ev.id;
      const existing = dedup.get(key);
      if (!existing || candidateQualityScore(ev) > candidateQualityScore(existing)) {
        dedup.set(key, ev);
      }
    }
  }

  return Array.from(dedup.values()).sort(
    (a, b) => Date.parse(a.startIso) - Date.parse(b.startIso)
  );
}
