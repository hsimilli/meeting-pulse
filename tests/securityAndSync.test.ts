import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { createDefaultMobilePushSettings, createDefaultSettings, StateStore } from '../src/main/store';
import { extractMeetingLink, parseGoogleEvent } from '../src/shared/calendarApi';
import {
  buildMobileSyncPayload,
  buildMobileSyncUrl,
  decodeMobileSyncPayload,
  encodeMobileSyncPayload
} from '../src/shared/mobileSync';
import { isSafeHttpsUrl, sanitizeExternalUrl } from '../src/shared/urlSafety';

describe('URL safety validation', () => {
  it('allows valid HTTPS URLs and blocks dangerous or non-HTTPS schemes', () => {
    expect(isSafeHttpsUrl('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(sanitizeExternalUrl('  https://zoom.us/j/12345  ')).toBe('https://zoom.us/j/12345');

    expect(isSafeHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpsUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeHttpsUrl('http://insecure.example.com/meeting')).toBe(false);
    expect(isSafeHttpsUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpsUrl('https://user:pass@meet.google.com/abc')).toBe(false);
    expect(isSafeHttpsUrl(`https://example.com/${'a'.repeat(2100)}`)).toBe(false);
  });

  it('strips unsafe hangoutLink and htmlLink values during Google event parsing', () => {
    const link = extractMeetingLink({
      id: 'evt-unsafe',
      hangoutLink: 'javascript:alert(1)',
      description: 'Backup link: https://meet.google.com/xyz-abcd-efg'
    });
    expect(link?.url).toBe('https://meet.google.com/xyz-abcd-efg');

    const parsed = parseGoogleEvent(
      {
        id: 'evt-unsafe-2',
        summary: 'Security Test',
        start: { dateTime: '2026-12-14T10:00:00Z' },
        end: { dateTime: '2026-12-14T10:30:00Z' },
        hangoutLink: 'file:///C:/Windows/notepad.exe',
        htmlLink: 'http://phish.example.com/cal'
      },
      'primary'
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.meetingLink).toBeUndefined();
    expect(parsed?.htmlLink).toBeUndefined();
  });
});

describe('StateStore security and eventAction pruning', () => {
  it('refuses plaintext OAuth token persistence when OS encryption is unavailable', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-no-dpapi-'));
    const store = new StateStore(tmpDir, {
      isAvailable: () => false,
      encrypt: (p) => p,
      decrypt: (c) => c
    });

    expect(() =>
      store.upsertGoogleAccount('user@example.com', {
        accessToken: 'secret-token',
        expiresAt: Date.now() + 3600_000
      })
    ).toThrow(/encryption is unavailable/i);
  });

  it('prunes the oldest updatedAt eventActions when exceeding 250 entries', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-prune-'));
    const store = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });

    for (let i = 0; i < 260; i += 1) {
      store.setEventAction(`evt-${i}`, () => ({
        snoozeCount: 0,
        action: 'joined',
        updatedAt: 1000 + i
      }));
    }

    const keys = Object.keys(store.getState().eventActions);
    // Triggers pruning at 251 entries down to 200 (evicting evt-0..evt-50), then +9 adds (evt-251..evt-259)
    expect(keys.length).toBe(209);
    expect(store.getState().eventActions['evt-0']).toBeUndefined();
    expect(store.getState().eventActions['evt-50']).toBeUndefined();
    expect(store.getState().eventActions['evt-51']).toBeDefined();
    expect(store.getState().eventActions['evt-259']).toBeDefined();
  });
});

describe('Desktop-to-mobile configuration sync', () => {
  it('round-trips VIP/mute pins and ntfy settings while stripping secret auth tokens', () => {
    const settings = {
      ...createDefaultSettings(),
      headsUpMinutes: 5,
      takeoverMinutes: 2,
      mobilePush: {
        ...createDefaultMobilePushSettings(),
        enabled: true,
        topic: 'mp-0123456789abcdef0123456789abcdef',
        authToken: 'tk_super_secret_should_not_export',
        privacyMode: true
      }
    };

    const payload = buildMobileSyncPayload(settings, {
      timeSlots: {},
      series: {
        'series:vip-board': {
          key: 'series:vip-board',
          label: 'Board Sync',
          joinedCount: 3,
          skippedCount: 0,
          lateCount: 0,
          emaLateSeconds: 0,
          pin: 'vip',
          lastUpdated: 100
        },
        'series:noisy': {
          key: 'series:noisy',
          label: 'Optional Coffee Chat',
          joinedCount: 0,
          skippedCount: 5,
          lateCount: 0,
          emaLateSeconds: 0,
          pin: 'muted',
          lastUpdated: 100
        }
      },
      attendees: {
        'ceo@company.com': {
          email: 'ceo@company.com',
          displayName: 'CEO',
          joinedCount: 2,
          skippedCount: 0,
          pin: 'vip'
        }
      },
      history: []
    });

    expect(payload.mobilePush.authToken).toBe('');
    const url = buildMobileSyncUrl('https://hsimilli.github.io/meeting-pulse/', payload);
    expect(url).toContain('#sync=');

    const decoded = decodeMobileSyncPayload(url);
    expect(decoded).not.toBeNull();
    expect(decoded?.headsUpMinutes).toBe(5);
    expect(decoded?.takeoverMinutes).toBe(2);
    expect(decoded?.mobilePush.privacyMode).toBe(true);
    expect(decoded?.mobilePush.authToken).toBe('');
    expect(decoded?.vipSeries).toEqual([{ key: 'series:vip-board', label: 'Board Sync' }]);
    expect(decoded?.mutedSeries).toEqual([{ key: 'series:noisy', label: 'Optional Coffee Chat' }]);
    expect(decoded?.vipAttendees).toEqual([{ email: 'ceo@company.com', displayName: 'CEO' }]);

    expect(decodeMobileSyncPayload('not-valid-base64!')).toBeNull();
    expect(decodeMobileSyncPayload(encodeMobileSyncPayload({ ...payload, v: 99 as 1 }))).toBeNull();
  });
});
