import { describe, expect, it } from 'vitest';
import {
  extractMeetingLink,
  fetchGoogleEvents,
  mergeMultiAccountEvents,
  parseGoogleClientCredentialsJson,
  parseGoogleEvent
} from '../src/main/googleCalendar';

describe('Google Calendar parsing', () => {
  it('extracts Google Meet, Zoom, and Teams links accurately', () => {
    expect(
      extractMeetingLink({
        id: '1',
        hangoutLink: 'https://meet.google.com/abc-defg-hij'
      })
    ).toEqual({
      url: 'https://meet.google.com/abc-defg-hij',
      provider: 'google-meet'
    });

    expect(
      extractMeetingLink({
        id: '2',
        description: 'Join Zoom: https://acme.zoom.us/j/98123456789?pwd=xyz'
      })
    ).toEqual({
      url: 'https://acme.zoom.us/j/98123456789?pwd=xyz',
      provider: 'zoom'
    });

    expect(
      extractMeetingLink({
        id: '3',
        location: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc'
      })
    ).toEqual({
      url: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc',
      provider: 'teams'
    });
  });

  it('parses Google event including self RSVP and skips cancelled events', () => {
    const cancelled = parseGoogleEvent(
      { id: 'c1', status: 'cancelled' },
      'primary'
    );
    expect(cancelled).toBeNull();

    const parsed = parseGoogleEvent(
      {
        id: 'ev-42',
        recurringEventId: 'rec-42',
        summary: 'Product Roadmap',
        start: { dateTime: '2026-12-14T15:00:00Z' },
        end: { dateTime: '2026-12-14T15:45:00Z' },
        attendees: [
          { email: 'me@acme.com', self: true, responseStatus: 'tentative' },
          { email: 'boss@acme.com', organizer: true, responseStatus: 'accepted' }
        ],
        conferenceData: {
          entryPoints: [
            { entryPointType: 'video', uri: 'https://meet.google.com/aaa-bbbb-ccc' }
          ]
        }
      },
      'primary',
      'Primary'
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.userResponseStatus).toBe('tentative');
    expect(parsed?.meetingLink?.provider).toBe('google-meet');
    expect(parsed?.isAllDay).toBe(false);
  });

  it('parses Desktop OAuth client_secret JSON', () => {
    const creds = parseGoogleClientCredentialsJson(
      JSON.stringify({
        installed: {
          client_id: '12345.apps.googleusercontent.com',
          client_secret: 'GOCSPX-secret'
        }
      })
    );
    expect(creds).toEqual({
      clientId: '12345.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-secret'
    });
  });

  it('deduplicates cross-account invitations by iCalUID + startIso while preserving separate events', () => {
    const workCopy = parseGoogleEvent(
      {
        id: 'work-1',
        iCalUID: 'shared-uid-99@google.com',
        summary: 'Shared Sync',
        start: { dateTime: '2026-12-14T14:00:00Z' },
        end: { dateTime: '2026-12-14T14:30:00Z' },
        hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc',
        attendees: [{ email: 'hans@circuskitchens.com', self: true, responseStatus: 'accepted' }]
      },
      'primary',
      'Work',
      'hans@circuskitchens.com'
    )!;

    const personalCopy = parseGoogleEvent(
      {
        id: 'pers-1',
        iCalUID: 'shared-uid-99@google.com',
        summary: 'Shared Sync',
        start: { dateTime: '2026-12-14T14:00:00Z' },
        end: { dateTime: '2026-12-14T14:30:00Z' },
        attendees: [{ email: 'hans@gmail.com', self: true, responseStatus: 'needsAction' }]
      },
      'primary',
      'Personal',
      'hans@gmail.com'
    )!;

    const dentist = parseGoogleEvent(
      {
        id: 'pers-2',
        iCalUID: 'dentist-uid@google.com',
        summary: 'Dentist',
        start: { dateTime: '2026-12-14T16:00:00Z' },
        end: { dateTime: '2026-12-14T16:30:00Z' }
      },
      'primary',
      'Personal',
      'hans@gmail.com'
    )!;

    const merged = mergeMultiAccountEvents([[personalCopy, dentist], [workCopy]]);
    expect(merged).toHaveLength(2);
    expect(merged[0].accountEmail).toBe('hans@circuskitchens.com');
    expect(merged[1].title).toBe('Dentist');
  });

  it('returns empty list when selectedCalendarIds is empty', async () => {
    const res = await fetchGoogleEvents(
      'fake-token',
      [],
      [],
      '2026-12-14T00:00:00Z',
      '2026-12-15T00:00:00Z',
      'hans@gmail.com'
    );
    expect(res).toEqual([]);
  });
});
