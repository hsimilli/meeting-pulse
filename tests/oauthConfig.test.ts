import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { loadBundledOAuthConfig, resolveOAuthCredentials } from '../src/main/oauthConfig';
import { createDefaultSettings, mergePersistedState, StateStore } from '../src/main/store';

describe('oauthConfig & mode-isolated store', () => {
  it('loads bundled OAuth config from env vars first', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-oauth-env-'));
    fs.writeFileSync(
      path.join(tmpDir, 'oauth.config.json'),
      JSON.stringify({ clientId: 'file-id', clientSecret: 'file-secret' })
    );

    const cfg = loadBundledOAuthConfig([tmpDir], {
      MEETINGPULSE_GOOGLE_CLIENT_ID: 'env-id',
      MEETINGPULSE_GOOGLE_CLIENT_SECRET: 'env-secret'
    });

    expect(cfg).toEqual({ clientId: 'env-id', clientSecret: 'env-secret' });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('loads bundled OAuth config from Google installed JSON or flat JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-oauth-json-'));
    fs.writeFileSync(
      path.join(tmpDir, 'oauth.config.json'),
      JSON.stringify({
        installed: {
          client_id: '12345.apps.googleusercontent.com',
          client_secret: 'GOCSPX-xyz'
        }
      })
    );

    const cfg = loadBundledOAuthConfig([tmpDir], {});
    expect(cfg).toEqual({
      clientId: '12345.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-xyz'
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves custom credentials over bundled credentials', () => {
    const settings = createDefaultSettings();
    const bundled = { clientId: 'bundled-id', clientSecret: 'bundled-sec' };

    expect(resolveOAuthCredentials(settings, bundled)).toEqual({
      clientId: 'bundled-id',
      clientSecret: 'bundled-sec',
      source: 'bundled'
    });

    expect(
      resolveOAuthCredentials(
        { ...settings, googleClientId: 'custom-id', googleClientSecret: 'custom-sec' },
        bundled
      )
    ).toEqual({
      clientId: 'custom-id',
      clientSecret: 'custom-sec',
      source: 'custom'
    });

    expect(resolveOAuthCredentials(settings, { clientId: '', clientSecret: '' })).toEqual({
      clientId: '',
      clientSecret: '',
      source: 'none'
    });
  });

  it('isolates demo learning history from google workspace learning history', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-store-iso-'));
    const store = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });

    expect(store.getLearning('demo').history.length).toBeGreaterThan(0);
    expect(store.getLearning('google').history).toHaveLength(0);

    const mergedV1 = mergePersistedState({
      settings: { mode: 'google' },
      learning: {
        timeSlots: {},
        series: {},
        attendees: {},
        history: [
          {
            id: 'legacy-1',
            eventId: 'e1',
            seriesKey: 's1',
            title: 'Legacy',
            scheduledStartIso: new Date().toISOString(),
            action: 'joined',
            actionAtIso: new Date().toISOString(),
            offsetSeconds: 0,
            importanceScore: 70,
            missRiskScore: 30
          }
        ]
      }
    });

    expect(mergedV1.learningByMode.google.history).toHaveLength(1);
    expect(mergedV1.learningByMode.demo.history.length).toBeGreaterThan(0);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores, updates calendars, and removes multiple Google accounts independently', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-multi-acc-'));
    const store = new StateStore(tmpDir, undefined, { allowPlaintextTokenFallback: true });

    store.upsertGoogleAccount('hans@circuskitchens.com', {
      accessToken: 'tok-work',
      refreshToken: 'ref-work',
      expiresAt: Date.now() + 3600_000
    });
    store.upsertGoogleAccount('hans@gmail.com', {
      accessToken: 'tok-personal',
      refreshToken: 'ref-personal',
      expiresAt: Date.now() + 3600_000
    });

    expect(store.getGoogleAccounts()).toHaveLength(2);
    expect(store.getAccountTokens('hans@circuskitchens.com')?.accessToken).toBe('tok-work');
    expect(store.getAccountTokens('hans@gmail.com')?.accessToken).toBe('tok-personal');

    store.updateAccountCalendars(
      'hans@gmail.com',
      [
        { id: 'hans@gmail.com', summary: 'Personal', primary: true },
        { id: 'family-123', summary: 'Family' }
      ],
      true
    );
    expect(
      store.getGoogleAccounts().find((a) => a.email === 'hans@gmail.com')?.selectedCalendarIds
    ).toEqual(['hans@gmail.com']);

    store.setAccountSelectedCalendars('hans@gmail.com', ['hans@gmail.com', 'family-123']);
    expect(
      store.getGoogleAccounts().find((a) => a.email === 'hans@gmail.com')?.selectedCalendarIds
    ).toEqual(['hans@gmail.com', 'family-123']);

    store.removeGoogleAccount('hans@gmail.com');
    expect(store.getGoogleAccounts().map((a) => a.email)).toEqual(['hans@circuskitchens.com']);

    // Legacy v2 token migration check
    const migrated = mergePersistedState({
      settings: { userEmail: 'legacy@circuskitchens.com', selectedCalendarIds: ['cal-a'] },
      oauthTokensPlain: { accessToken: 'legacy-tok', expiresAt: Date.now() + 1000 }
    });
    expect(migrated.googleAccounts).toHaveLength(1);
    expect(migrated.googleAccounts[0].email).toBe('legacy@circuskitchens.com');
    expect(migrated.googleAccounts[0].selectedCalendarIds).toEqual(['cal-a']);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
