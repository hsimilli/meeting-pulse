import { CalendarEvent, CalendarOption } from '../shared/types';

const MIN = 60_000;
const HOUR = 60 * MIN;

export function getDemoCalendars(): CalendarOption[] {
  return [
    {
      id: 'primary',
      summary: 'alex.morgan@acme-workspace.com (Primary)',
      primary: true,
      backgroundColor: '#3b82f6'
    },
    {
      id: 'team-engineering',
      summary: 'Product & Engineering Syncs',
      primary: false,
      backgroundColor: '#8b5cf6'
    }
  ];
}

export function generateDemoEvents(anchorMs = Date.now(), userEmail = 'alex.morgan@acme-workspace.com'): CalendarEvent[] {
  // Align anchor slightly so demo schedule looks crisp and predictable
  const iso = (offsetMs: number) => new Date(anchorMs + offsetMs).toISOString();

  return [
    {
      id: 'demo-prev-standup',
      recurringEventId: 'rec-morning-standup',
      calendarId: 'team-engineering',
      calendarName: 'Product & Engineering Syncs',
      title: 'Core Platform Daily Standup',
      description: 'Quick 15m status check across backend and frontend leads.',
      startIso: iso(-17 * MIN),
      endIso: iso(-2 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: 'maya.lin@acme-workspace.com',
      organizerName: 'Maya Lin',
      userResponseStatus: 'accepted',
      attendees: [
        { email: userEmail, displayName: 'Alex Morgan', responseStatus: 'accepted', self: true },
        { email: 'maya.lin@acme-workspace.com', displayName: 'Maya Lin', responseStatus: 'accepted', organizer: true },
        { email: 'liam.k@acme-workspace.com', displayName: 'Liam K', responseStatus: 'accepted' },
        { email: 'priya.n@acme-workspace.com', displayName: 'Priya Nair', responseStatus: 'accepted' }
      ],
      meetingLink: {
        url: 'https://meet.google.com/abc-defg-hij',
        provider: 'google-meet'
      }
    },
    {
      id: 'demo-client-vip',
      recurringEventId: 'rec-weekly-acme-client-sync',
      calendarId: 'primary',
      calendarName: 'Primary',
      title: 'Client Escalation & Launch Sync',
      description: 'Reviewing Q4 rollout blockers with Northstar Health stakeholders.',
      startIso: iso(3.5 * MIN),
      endIso: iso(33.5 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: userEmail,
      organizerName: 'Alex Morgan',
      userResponseStatus: 'accepted',
      attendees: [
        { email: userEmail, displayName: 'Alex Morgan', responseStatus: 'accepted', self: true, organizer: true },
        { email: 'sarah.chen@client-partner.io', displayName: 'Sarah Chen', responseStatus: 'accepted' },
        { email: 'david.ross@client-partner.io', displayName: 'David Ross', responseStatus: 'accepted' }
      ],
      meetingLink: {
        url: 'https://meet.google.com/xyz-client-vip',
        provider: 'google-meet'
      }
    },
    {
      id: 'demo-1on1-maya',
      recurringEventId: 'rec-eng-1on1-maya',
      calendarId: 'primary',
      calendarName: 'Primary',
      title: '1:1 Alex <> Maya',
      description: 'Weekly coaching, roadmap priorities, and hiring feedback.',
      startIso: iso(48 * MIN),
      endIso: iso(78 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: 'maya.lin@acme-workspace.com',
      organizerName: 'Maya Lin',
      userResponseStatus: 'accepted',
      attendees: [
        { email: userEmail, displayName: 'Alex Morgan', responseStatus: 'accepted', self: true },
        { email: 'maya.lin@acme-workspace.com', displayName: 'Maya Lin', responseStatus: 'accepted', organizer: true }
      ],
      meetingLink: {
        url: 'https://meet.google.com/one-on-one-maya',
        provider: 'google-meet'
      }
    },
    {
      id: 'demo-all-hands-fyi',
      recurringEventId: 'rec-all-hands-fyi',
      calendarId: 'primary',
      calendarName: 'Primary',
      title: 'Company Townhall FYI (Optional)',
      description: 'Recorded monthly company-wide updates. Optional attendance.',
      startIso: iso(2 * HOUR + 15 * MIN),
      endIso: iso(3 * HOUR + 15 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: 'ops@acme-workspace.com',
      organizerName: 'Workplace Ops',
      userResponseStatus: 'tentative',
      attendees: Array.from({ length: 22 }, (_, i) => ({
        email: i === 0 ? userEmail : `team${i}@acme-workspace.com`,
        displayName: i === 0 ? 'Alex Morgan' : `Teammate ${i}`,
        responseStatus: i === 0 ? 'tentative' : 'accepted',
        self: i === 0
      })),
      meetingLink: {
        url: 'https://meet.google.com/all-hands-stream',
        provider: 'google-meet'
      }
    },
    {
      id: 'demo-design-review',
      calendarId: 'team-engineering',
      calendarName: 'Product & Engineering Syncs',
      title: 'Design Architecture Review',
      description: 'Sign-off on onboarding flow & telemetry alerts.',
      startIso: iso(3 * HOUR + 20 * MIN),
      endIso: iso(4 * HOUR + 5 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: 'elena.v@acme-workspace.com',
      organizerName: 'Elena Vance',
      userResponseStatus: 'accepted',
      attendees: [
        { email: userEmail, displayName: 'Alex Morgan', responseStatus: 'accepted', self: true },
        { email: 'elena.v@acme-workspace.com', displayName: 'Elena Vance', responseStatus: 'accepted', organizer: true },
        { email: 'marcus.b@acme-workspace.com', displayName: 'Marcus Bell', responseStatus: 'accepted' },
        { email: 'zoe.w@acme-workspace.com', displayName: 'Zoe Wang', responseStatus: 'accepted' }
      ],
      meetingLink: {
        url: 'https://zoom.us/j/98412345678',
        provider: 'zoom'
      }
    },
    {
      id: 'demo-tomorrow-kickoff',
      calendarId: 'primary',
      calendarName: 'Primary',
      title: 'Q1 Budget & Vendor Kickoff',
      description: 'Finance + Procurement alignment.',
      startIso: iso(22 * HOUR),
      endIso: iso(22 * HOUR + 45 * MIN),
      isAllDay: false,
      transparency: 'opaque',
      organizerEmail: userEmail,
      organizerName: 'Alex Morgan',
      userResponseStatus: 'accepted',
      attendees: [
        { email: userEmail, displayName: 'Alex Morgan', responseStatus: 'accepted', self: true, organizer: true },
        { email: 'finance@acme-workspace.com', displayName: 'Finance Lead', responseStatus: 'accepted' },
        { email: 'partner@vendor-cloud.com', displayName: 'Vendor Partner', responseStatus: 'accepted' }
      ],
      meetingLink: {
        url: 'https://meet.google.com/q1-budget-sync',
        provider: 'google-meet'
      }
    }
  ];
}
