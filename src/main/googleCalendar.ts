import * as crypto from 'crypto';
import * as http from 'http';
import {
  Attendee,
  AttendeeResponseStatus,
  CalendarEvent,
  CalendarOption,
  MeetingLink,
  MeetingProvider,
  OAuthTokens
} from '../shared/types';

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
  if (raw.hangoutLink) {
    return {
      url: raw.hangoutLink,
      provider: classifyProvider(raw.hangoutLink)
    };
  }

  const videoEntry = raw.conferenceData?.entryPoints?.find(
    (ep) => ep.entryPointType === 'video' && ep.uri
  );
  if (videoEntry?.uri) {
    return {
      url: videoEntry.uri,
      provider: classifyProvider(videoEntry.uri)
    };
  }

  const haystack = `${raw.location ?? ''}\n${raw.description ?? ''}`;
  for (const regex of VIDEO_URL_PATTERNS) {
    const match = haystack.match(regex);
    if (match?.[0]) {
      return {
        url: match[0],
        provider: classifyProvider(match[0])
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
    htmlLink: raw.htmlLink
  };
}

export function parseGoogleClientCredentialsJson(jsonText: string): {
  clientId: string;
  clientSecret: string;
} {
  const parsed = JSON.parse(jsonText) as {
    installed?: { client_id?: string; client_secret?: string };
    web?: { client_id?: string; client_secret?: string };
  };
  const block = parsed.installed ?? parsed.web;
  if (!block?.client_id) {
    throw new Error('JSON file does not contain installed.client_id or web.client_id.');
  }
  return {
    clientId: block.client_id.trim(),
    clientSecret: (block.client_secret ?? '').trim()
  };
}

function base64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export async function authenticateWithGoogleOAuth(
  clientId: string,
  clientSecret: string,
  openExternalUrl: (url: string) => Promise<void> | void,
  signal?: AbortSignal
): Promise<{ tokens: OAuthTokens; email: string }> {
  if (!clientId.trim()) {
    throw new Error('Google OAuth Client ID is not configured.');
  }
  if (signal?.aborted) {
    throw new Error('Sign-in was cancelled.');
  }

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
    (resolve, reject) => {
      let settled = false;
      let boundRedirectUri = '';

      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        server.close();
      };

      const onAbort = () => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Sign-in was cancelled.'));
        }
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      const server = http.createServer((req, res) => {
        if (!req.url) return;
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/oauth2callback') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const errorParam = url.searchParams.get('error');
        const returnedState = url.searchParams.get('state');
        const authCode = url.searchParams.get('code');

        if (errorParam || !authCode || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<html><body style="font-family:Segoe UI,sans-serif;background:#0f172a;color:#f8fafc;padding:40px;"><h2>Sign-in could not be completed</h2><p>You can close this tab and retry in MeetingPulse.</p></body></html>'
          );
          if (!settled) {
            settled = true;
            cleanup();
            if (errorParam === 'access_denied') {
              reject(new Error('Sign-in was cancelled in your browser.'));
            } else {
              reject(new Error(errorParam || 'OAuth state mismatch or missing code.'));
            }
          }
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<html><body style="font-family:Segoe UI,sans-serif;background:#0b101b;color:#f8fafc;padding:40px;text-align:center;"><h2>Connected to MeetingPulse</h2><p style="color:#94a3b8;">Google Workspace Calendar access is active. You can close this tab.</p></body></html>'
        );

        if (!settled) {
          settled = true;
          cleanup();
          resolve({ code: authCode, redirectUri: boundRedirectUri });
        }
      });

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Google sign-in timed out after 3 minutes.'));
        }
      }, 180_000);

      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          if (!settled) {
            settled = true;
            cleanup();
            reject(new Error('Failed to start local OAuth callback listener.'));
          }
          return;
        }
        boundRedirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;

        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId.trim());
        authUrl.searchParams.set('redirect_uri', boundRedirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set(
          'scope',
          'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/userinfo.email'
        );
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'select_account consent');
        authUrl.searchParams.set('state', state);

        Promise.resolve(openExternalUrl(authUrl.toString())).catch((err) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          }
        });
      });

      server.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      });
    }
  );

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri
  });
  if (clientSecret.trim()) {
    body.set('client_secret', clientSecret.trim());
  }

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!tokenResp.ok) {
    const errText = await tokenResp.text();
    if (errText.includes('invalid_client')) {
      throw new Error('Google OAuth Client ID/Secret is invalid or misconfigured.');
    }
    throw new Error(`Token exchange failed (${tokenResp.status}): ${errText}`);
  }

  const tokenJson = (await tokenResp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  };

  const tokens: OAuthTokens = {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresAt: Date.now() + tokenJson.expires_in * 1000,
    scope: tokenJson.scope
  };

  const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.accessToken}` }
  });
  let email = '';
  if (userResp.ok) {
    const userJson = (await userResp.json()) as { email?: string };
    email = userJson.email ?? '';
  }

  return { tokens, email };
}

export async function refreshGoogleAccessToken(
  tokens: OAuthTokens,
  clientId: string,
  clientSecret: string
): Promise<OAuthTokens> {
  if (!tokens.refreshToken) {
    throw new Error('No refresh token available. Please sign in again.');
  }

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    refresh_token: tokens.refreshToken,
    grant_type: 'refresh_token'
  });
  if (clientSecret.trim()) {
    body.set('client_secret', clientSecret.trim());
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to refresh Google token (${resp.status}): ${text}`);
  }

  const json = (await resp.json()) as {
    access_token: string;
    expires_in: number;
    scope?: string;
  };

  return {
    accessToken: json.access_token,
    refreshToken: tokens.refreshToken,
    expiresAt: Date.now() + json.expires_in * 1000,
    scope: json.scope ?? tokens.scope
  };
}

export async function listGoogleCalendars(
  accessToken: string,
  accountEmail?: string
): Promise<CalendarOption[]> {
  const resp = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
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

  const results = await Promise.all(
    selectedCalendarIds.map(async (calId) => {
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`
      );
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('maxResults', '100');
      url.searchParams.set('timeMin', timeMinIso);
      url.searchParams.set('timeMax', timeMaxIso);

      const resp = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!resp.ok) {
        throw new Error(`Calendar fetch error (${resp.status}) for ${calId}`);
      }
      const data = (await resp.json()) as { items?: GoogleRawEvent[] };
      const calMeta = calById.get(calId);
      const calName = calMeta?.summary ?? calId;
      return (data.items ?? [])
        .map((item) =>
          parseGoogleEvent(item, calId, calName, accountEmail, calMeta?.backgroundColor)
        )
        .filter((e): e is CalendarEvent => e !== null);
    })
  );

  return mergeMultiAccountEvents(results);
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
